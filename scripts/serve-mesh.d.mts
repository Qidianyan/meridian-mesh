export interface LoggedHttpRequest {
  method: string;
  path: string;
  origin: string | null;
  authorizationPresent: boolean;
  status: number;
}

export interface StaticCorsServerHandle {
  port: number;
  origin: string;
  requestLog: LoggedHttpRequest[];
  close: () => Promise<void>;
}

export function startStaticCorsServer(
  folder: string,
  host: string,
  port: number
): Promise<StaticCorsServerHandle>;
