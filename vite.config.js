import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base so the build works from https://hackerboypro29.github.io/quienva/
export default defineConfig({ plugins: [react()], base: './' })
