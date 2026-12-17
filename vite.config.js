import { defineConfig } from 'vite';

// GitHub Pages는 사이트를 /<저장소 이름>/ 아래에 올린다(OV4).
// 배포할 때 BASE_PATH=/저장소이름/ 으로 빌드한다. 로컬에서는 '/'.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
});
