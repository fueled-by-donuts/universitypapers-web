declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
// The two Worker globals this repo uses without @cloudflare/workers-types.
declare class HTMLRewriter {
  on(selector: string, handlers: { element?: (e: any) => unknown }): HTMLRewriter;
  transform(res: Response): Response;
}
