import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
// DM Sans (the EMIS font) is bundled with the app, so it shows on the LAN without internet.
import '@fontsource-variable/dm-sans'
import App from './App.jsx'
import './index.css'

// A data router (instead of BrowserRouter) so pages can use useBlocker, e.g. the nomination
// form warning before unsaved work is lost. App keeps declaring its routes with <Routes>.
const router = createBrowserRouter([{ path: '*', element: <App /> }])

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
