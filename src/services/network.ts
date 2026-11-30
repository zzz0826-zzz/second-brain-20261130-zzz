import net from 'node:net';
import type { FastifyRequest } from 'fastify';
import type { Config } from '../config';

/** 去掉 IPv4-mapped IPv6 前缀，只用于网段判定，不用于连接。 */
export function normalizeRemoteAddress(value: string | undefined): string {
  const raw = (value ?? '').trim();
  if (raw.startsWith('::ffff:')) {
    const v4 = raw.slice(7);
    if (net.isIPv4(v4)) return v4;
  }
  return raw;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.');
  if (parts.length !== 4) return -1;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part ?? '')) return -1;
    const n = Number(part);
    if (n > 255) return -1;
    value = value * 256 + n;
  }
  return value >>> 0;
}

function expandIpv6(raw: string): number[] {
  const ip = raw.toLowerCase().split('%')[0] ?? '';
  const pieces = ip.split('::');
  if (pieces.length > 2) return [];
  const left = pieces[0] ? pieces[0].split(':') : [];
  const right = pieces.length === 2 && pieces[1] ? pieces[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return [];
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ];
  if (groups.length !== 8) return [];
  return groups.map((g) => Number.parseInt(g || '0', 16));
}

/**
 * 仅覆盖 RFC1918/回环/链路本地与 IPv6 ULA/链路本地。
 * 不使用 X-Forwarded-For / X-Real-IP 等可伪造请求头。
 */
export function isPrivateAddress(input: string | undefined): boolean {
  const ip = normalizeRemoteAddress(input);
  if (!ip) return false;
  if (ip === '::1') return true;
  if (net.isIPv4(ip)) {
    const v = ipv4ToInt(ip);
    if (v < 0) return false;
    return (
      (v & 0xff000000) >>> 0 === 0x0a000000 || // 10/8
      (v & 0xfff00000) >>> 0 === 0xac100000 || // 172.16/12
      (v & 0xffff0000) >>> 0 === 0xc0a80000 || // 192.168/16
      (v & 0xff000000) >>> 0 === 0x7f000000 || // 127/8
      (v & 0xffff0000) >>> 0 === 0xa9fe0000 // 169.254/16
    );
  }
  if (net.isIPv6(ip)) {
    const g = expandIpv6(ip);
    if (g.length !== 8) return false;
    const first = g[0] ?? 0;
    // fc00::/7 唯一本地地址：16 位组的高 7 位为 1111110/1111101
    if (((first & 0xfe00) >>> 0) === 0xfc00) return true;
    // fe80::/10 链路本地
    if (((first & 0xffc0) >>> 0) === 0xfe80) return true;
    return g.slice(0, 7).every((x) => x === 0) && g[7] === 1;
  }
  return false;
}

/** 必须从 TCP 真实对端取地址；显式忽略代理头。 */
export function tcpRemoteAddress(req: FastifyRequest): string {
  const socket = req.raw.socket as net.Socket | undefined;
  return socket?.remoteAddress ?? '';
}

/** 只有显式 LAN 模式 + 私网真实对端才放宽 Secure；其余安全属性不变。 */
export function mayRelaxCookieSecure(req: FastifyRequest, cfg: Config): boolean {
  return cfg.LAN_MODE && isPrivateAddress(tcpRemoteAddress(req));
}
