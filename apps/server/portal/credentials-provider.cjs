// The published ESM import expects a callable default from this CJS provider.
// Normalize only this module, without changing NextAuth or Secure Auth.
const provider = require("./node_modules/next-auth/providers/credentials.js");
module.exports = provider.default ?? provider;
