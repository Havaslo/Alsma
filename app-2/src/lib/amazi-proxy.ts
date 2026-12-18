const outboundProxyPath = "/v1/outbound-proxy";

export const amaziOutboundProxyUrl = (baseUrl: string): string => {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/+$/u, "");
  url.pathname = path.endsWith(outboundProxyPath)
    ? path
    : `${path}${outboundProxyPath}`;
  url.search = "";
  url.hash = "";
  return url.toString();
};
