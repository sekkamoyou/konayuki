export function parseChzzkCookieBlob(value: string): { nidAuth?: string; nidSession?: string } {
  const cookies = new Map(value.split(/[;\n\r]+/).map((part) => part.trim()).filter(Boolean).map((part) => { const index = part.indexOf("="); return index < 0 ? ["", ""] : [part.slice(0, index).trim(), part.slice(index + 1).trim()]; }));
  return { nidAuth: cookies.get("NID_AUT"), nidSession: cookies.get("NID_SES") };
}
