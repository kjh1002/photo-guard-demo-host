import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
// Pretendard(OFL-1.1) 가변 글꼴, 글자 구간별 동적 서브셋. 자체 호스팅(CSP default-src 'self')이라 빌드에 포함된다
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
