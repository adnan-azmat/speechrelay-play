export type PlaygroundConfig = {
  appOrigin?: string;
  apiWaitlistUrl?: string;
  workerWsUrl?: string;
};

export const config: PlaygroundConfig = {
  appOrigin: process.env.NEXT_PUBLIC_APP_ORIGIN,
  apiWaitlistUrl: process.env.NEXT_PUBLIC_API_WAITLIST_URL,
  workerWsUrl: process.env.NEXT_PUBLIC_WORKER_WS_URL,
};

export function isConfigured(value: PlaygroundConfig = config): value is {
  appOrigin: string;
  workerWsUrl: string;
} {
  return Boolean(value.appOrigin && value.workerWsUrl);
}
