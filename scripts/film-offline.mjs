import "./film-loader.mjs";
globalThis.fetch = async () => {
  throw Error("Offline renderer has no network");
};
