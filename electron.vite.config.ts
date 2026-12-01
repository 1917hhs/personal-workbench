import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // unpdf 只有 ESM 版本，主进程是 CommonJS，所以打进包里而不是运行时 require
  main: { plugins: [externalizeDepsPlugin({ exclude: ['unpdf'] })] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: { plugins: [react()] }
})
