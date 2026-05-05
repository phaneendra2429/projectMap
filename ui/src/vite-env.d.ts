/// <reference types="vite/client" />

declare module "cytoscape-cose-bilkent" {
  import type cytoscape from "cytoscape";
  const register: (c: typeof cytoscape) => void;
  export default register;
}

interface ImportMetaEnv {
  readonly VITE_PROJECT_MAP_API: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
