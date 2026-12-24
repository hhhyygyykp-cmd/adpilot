import { registerHooks } from "node:module";
registerHooks({
  resolve(id, ctx, next) {
    if (id === "server-only")
      return {
        shortCircuit: true,
        url: "data:text/javascript,export default {}",
      };
    if (
      id.startsWith(".") &&
      !/\.[cm]?[jt]s$/.test(id) &&
      ctx.parentURL?.includes("/src/lib/")
    )
      return next(id + ".ts", ctx);
    return next(id, ctx);
  },
});
