/**
 * 浏览器语音识别封装。仅依赖 Web Speech API，不调用外部服务、不上传音频。
 * 不支持 Recognition 的浏览器直接隐藏入口，降级为文字录入，不产生死按钮或控制台报错。
 */

interface RecognitionAlternative {
  transcript: string;
}

interface RecognitionResult {
  0: RecognitionAlternative;
  isFinal: boolean;
}

interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface RecognitionErrorEvent {
  error: string;
}

interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

type RecognizerCtor = new () => Recognizer;

interface VoiceWindow {
  SpeechRecognition?: RecognizerCtor;
  webkitSpeechRecognition?: RecognizerCtor;
}

function ctor(): RecognizerCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as VoiceWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** 是否支持语音识别；入口组件据此决定是否渲染，测试可通过删除构造器模拟降级。 */
export function voiceSupported(): boolean {
  return ctor() !== null;
}

export interface VoiceHandlers {
  onInterim(text: string): void;
  onFinal(text: string): void;
  onError(message: string): void;
  onEnd(): void;
}

export interface VoiceSession {
  stop(): void;
  abort(): void;
}

function friendlyError(code: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed') return '需要麦克风权限才能语音输入';
  if (code === 'no-speech') return '没听清，请再说一次';
  if (code === 'network') return '识别服务暂不可用，请用文字输入';
  if (code === 'aborted') return '';
  return '语音识别失败，请用文字输入';
}

/**
 * 启动一次识别。结果通过回调返回，调用方只把最终文本放进确认卡，确认后才写库。
 * 返回 null 表示环境不支持（此时调用方不应渲染按钮）。
 */
export function startListening(handlers: VoiceHandlers): VoiceSession | null {
  const C = ctor();
  if (!C) return null;
  let recognizer: Recognizer;
  try {
    recognizer = new C();
  } catch {
    handlers.onError('语音识别无法启动，请用文字输入');
    handlers.onEnd();
    return null;
  }
  recognizer.lang = 'zh-CN';
  recognizer.continuous = false;
  recognizer.interimResults = true;

  let stopped = false;
  recognizer.onresult = (event) => {
    let interim = '';
    let final = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result?.[0]?.transcript ?? '';
      if (result?.isFinal) final += text;
      else interim += text;
    }
    if (interim) handlers.onInterim(interim);
    if (final.trim()) handlers.onFinal(final.trim());
  };
  recognizer.onerror = (event) => {
    const message = friendlyError(event?.error ?? '');
    if (message) handlers.onError(message);
    stopped = true;
  };
  recognizer.onend = () => {
    handlers.onEnd();
  };

  try {
    recognizer.start();
  } catch {
    handlers.onError('语音识别已在进行中');
    return { stop: () => undefined, abort: () => undefined };
  }
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      try { recognizer.stop(); } catch { /* 已结束 */ }
    },
    abort() {
      stopped = true;
      try { recognizer.abort(); } catch { /* 已结束 */ }
    },
  };
}
