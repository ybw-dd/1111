import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173, // 固定前端端口
    open: true, // 自动打开浏览器
    proxy: {
      '/api': {
        target: 'http://localhost:8000', // 后端服务地址（和你的后端端口一致！）
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '') // 关键：去掉请求路径中的 /api 前缀
      }
    }
  }
})