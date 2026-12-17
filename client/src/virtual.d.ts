declare module "virtual:public-media" {
  /** Every picture and film in public/, as [url, size in bytes]. Built by the Vite plugin in vite.config.ts. */
  const files: ReadonlyArray<readonly [string, number]>;
  export default files;
}
