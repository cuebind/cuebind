/// <reference types="vite/client" />
import type { CuebindApi } from '@shared/types'

declare global {
  interface Window {
    cuebind: CuebindApi
  }
}
