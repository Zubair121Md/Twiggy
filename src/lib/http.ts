export function rejectCrossSite(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "Cross-site request refused" }, { status: 403 });
  }
  return null;
}

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}
