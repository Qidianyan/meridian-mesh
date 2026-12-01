import type http from 'node:http';

export function startContainerServer(options?: {
  distDir?: string;
  host?: string;
  port?: number;
}): Promise<{
  server: http.Server;
  port: number;
  origin: string;
  close: () => Promise<void>;
}>;
