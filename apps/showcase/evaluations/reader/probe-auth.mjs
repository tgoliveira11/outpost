// Production build probe only. The deployment receives no reusable token.
export function credentials(env = process.env) {
  if (env.VERCEL_ENV !== "production" ||
      env.VERCEL_PROJECT_ID !== "prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" ||
      env.READER_BLOB_STORE_ID !== "store_yIZLTpZiffAeiNZF" ||
      !env.VERCEL_OIDC_TOKEN?.trim() ||
      env.READER_CATALOG_TOKEN || env.BLOB_READ_WRITE_TOKEN ||
      env.READER_CATALOG_READS !== "false") {
    throw Error("Probe isolation check failed");
  }
  return {storeId:env.READER_BLOB_STORE_ID,oidcToken:env.VERCEL_OIDC_TOKEN};
}
