/** Only same-site paths, so a crafted link state can't bounce people off-site after login. */
export const safeFrom = (from) => (typeof from === "string" && from.startsWith("/") && !from.startsWith("//") ? from : "/dashboard");
