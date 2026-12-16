import { BRIDGE_SCRIPT } from "./script";

const ADDRESS = /^(https:\/\/[A-Za-z0-9.-]+(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?)$/;

/** The text of the PowerShell program for one BPMSquare address (https, or http://127.0.0.1 for tests). ASCII only, CRLF line ends. */
export function bridgeProgram({ url }: { url: string }): string {
  const base = url.trim().replace(/\/+$/, "");
  if (!ADDRESS.test(base)) throw new Error("The bridge program needs a plain https address of BPMSquare.");
  return BRIDGE_SCRIPT.replace("__BRIDGE_URL__", base).replace(/\r?\n/g, "\r\n");
}

export const BRIDGE_FILE_NAME = "BPMSquare-Bridge.ps1";

/** The command the client runs, from the folder where the file was saved. */
export function bridgeCommand(server = "SQLSRV01", database = "MicrosoftDynamicsAX"): string {
  return `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\${BRIDGE_FILE_NAME} -Server ${server} -Database ${database}`;
}
