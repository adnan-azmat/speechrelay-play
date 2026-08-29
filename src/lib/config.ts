export type PlaygroundConfig = {
  appOrigin?: string;
  workerWsUrl?: string;
};

export const config: PlaygroundConfig = {
  appOrigin: process.env.NEXT_PUBLIC_APP_ORIGIN,
  workerWsUrl: process.env.NEXT_PUBLIC_WORKER_WS_URL,
};

export function isConfigured(value: PlaygroundConfig = config): value is {
  appOrigin: string;
  workerWsUrl: string;
} {
  return Boolean(value.appOrigin && value.workerWsUrl);
}
