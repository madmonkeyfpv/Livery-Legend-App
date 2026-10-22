/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the AI proxy (worker/), e.g. https://livery-legend-ai.example.workers.dev */
  readonly VITE_AI_ENDPOINT?: string;
}
