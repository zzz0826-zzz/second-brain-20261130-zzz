export interface EmailProvider {
  readonly verificationEnabled: boolean;
  sendVerification(input: { email: string; nickname: string; token: string }): Promise<void>;
}

/**
 * 本期实现：console provider（不真实发信）。
 * 切换 SMTP 的接入点：实现 EmailProvider 并在此工厂按 EMAIL_PROVIDER 返回即可，
 * 业务层只依赖接口，不感知具体实现。
 */
const consoleProvider: EmailProvider = {
  verificationEnabled: false,
  async sendVerification({ email, nickname, token }) {
    console.info(
      `[email:console] 收件人=${nickname}<${email}> 邮箱验证暂未启用，验证令牌=${token}`
    );
  },
};

export function createEmailProvider(): EmailProvider {
  return consoleProvider;
}
