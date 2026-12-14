import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, InputNumber, Modal, Result, Select, Spin, Tooltip, Typography } from 'antd'
import {
  CloseOutlined,
  DownloadOutlined,
  ExportOutlined,
  FilePdfOutlined,
  LeftOutlined,
  RightOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import './PdfViewer.css'

// Bundled with the app (never a CDN), so the viewer works on the LAN without internet. It must be
// set in the module that renders <Document>.
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

// Fonts for PDFs that use the standard PDF fonts without embedding them (the generated nomination
// form does). Served by the Vite config from the installed pdfjs-dist.
const DOCUMENT_OPTIONS = { standardFontDataUrl: '/pdfjs/standard_fonts/' }

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]
const FIT = 'fit'
const PAGE_GAP = 16
// PDF points to CSS pixels.
const PT_TO_PX = 96 / 72

// A PDF in a modal: pages on a soft backdrop, page navigation, zoom (fit to width by default),
// open in a new tab and download. Text can be selected and found with the browser's search.
export default function PdfViewer({ open, title, subtitle, fileUrl, downloadUrl, onClose }) {
  // A callback ref: the modal renders its content after mounting, so the stage element is only
  // known once it appears.
  const [stage, setStage] = useState(null)
  const pageRefs = useRef([])
  const [numPages, setNumPages] = useState(0)
  const [pageWidthPt, setPageWidthPt] = useState(612)
  const [currentPage, setCurrentPage] = useState(1)
  const [zoom, setZoom] = useState(FIT)
  const [containerWidth, setContainerWidth] = useState(0)
  const [failed, setFailed] = useState(false)

  // Width available for a page, kept up to date as the window resizes.
  useEffect(() => {
    if (!stage) return undefined
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])

  // The stage's content box already excludes its padding and scrollbar.
  const fitWidth = Math.max(240, Math.min(containerWidth, 1100))
  const pageWidth = zoom === FIT ? fitWidth : Math.round(pageWidthPt * PT_TO_PX * zoom)
  const effectiveZoom = pageWidth / (pageWidthPt * PT_TO_PX)

  const onLoadSuccess = useCallback(async (pdf) => {
    setNumPages(pdf.numPages)
    setFailed(false)
    const first = await pdf.getPage(1)
    setPageWidthPt(first.getViewport({ scale: 1 }).width)
  }, [])

  // The page indicator follows scrolling: the page whose top passed a third of the view.
  const onScroll = () => {
    const container = stage
    if (!container) return
    const line = container.scrollTop + container.clientHeight / 3
    let page = 1
    pageRefs.current.forEach((element, index) => {
      if (element && element.offsetTop <= line) page = index + 1
    })
    setCurrentPage(page)
  }

  const goToPage = (page) => {
    const target = Math.min(Math.max(1, page || 1), numPages || 1)
    setCurrentPage(target)
    pageRefs.current[target - 1]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const stepZoom = (direction) => {
    const current = effectiveZoom
    const next =
      direction > 0
        ? (ZOOM_STEPS.find((step) => step > current + 0.01) ?? ZOOM_STEPS.at(-1))
        : ([...ZOOM_STEPS].reverse().find((step) => step < current - 0.01) ?? ZOOM_STEPS[0])
    setZoom(next)
  }

  // Keyboard: + and - zoom, 0 fits the width. Page Up/Down and arrows scroll as usual.
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === '+' || event.key === '=') stepZoom(1)
      else if (event.key === '-') stepZoom(-1)
      else if (event.key === '0') setZoom(FIT)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const zoomOptions = [
    { value: FIT, label: 'Fit width' },
    ...ZOOM_STEPS.map((step) => ({ value: step, label: `${Math.round(step * 100)}%` })),
  ]
  // A zoom picked with +/- shows as its percentage; fit width shows its label.
  const zoomValue = zoom === FIT ? FIT : zoom

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      centered
      destroyOnHidden
      width="min(1180px, 96vw)"
      className="pdf-viewer-modal"
      styles={{ container: { padding: 0, overflow: 'hidden' }, body: { padding: 0 } }}
    >
      <div className="pdf-viewer">
        <header className="pdf-viewer-header">
          <span className="pdf-viewer-chip" aria-hidden>
            <FilePdfOutlined />
          </span>
          <div className="pdf-viewer-title">
            <Typography.Text strong ellipsis={{ tooltip: title }} className="pdf-viewer-name">
              {title}
            </Typography.Text>
            {subtitle && <span className="pdf-viewer-sub">{subtitle}</span>}
          </div>
          <Tooltip title="Close">
            <Button type="text" icon={<CloseOutlined />} aria-label="Close viewer" onClick={onClose} />
          </Tooltip>
        </header>

        <div className="pdf-viewer-toolbar" role="toolbar" aria-label="Document controls">
          <div className="pdf-viewer-group">
            <Tooltip title="Previous page">
              <Button type="text" icon={<LeftOutlined />} aria-label="Previous page" disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)} />
            </Tooltip>
            <span className="pdf-viewer-pages">
              <InputNumber
                size="small"
                min={1}
                max={numPages || 1}
                value={currentPage}
                controls={false}
                aria-label="Page number"
                className="pdf-viewer-page-input"
                onPressEnter={(event) => goToPage(Number(event.target.value))}
                onChange={(value) => value && goToPage(value)}
              />
              <span className="pdf-viewer-of">of {numPages || '–'}</span>
            </span>
            <Tooltip title="Next page">
              <Button type="text" icon={<RightOutlined />} aria-label="Next page" disabled={currentPage >= numPages} onClick={() => goToPage(currentPage + 1)} />
            </Tooltip>
          </div>

          <div className="pdf-viewer-group">
            <Tooltip title="Zoom out (−)">
              <Button type="text" icon={<ZoomOutOutlined />} aria-label="Zoom out" disabled={effectiveZoom <= ZOOM_STEPS[0] + 0.01} onClick={() => stepZoom(-1)} />
            </Tooltip>
            <Select
              size="small"
              value={zoomValue}
              options={zoomOptions}
              onChange={setZoom}
              aria-label="Zoom"
              popupMatchSelectWidth={false}
              className="pdf-viewer-zoom"
              labelRender={({ value }) => (value === FIT ? `Fit · ${Math.round(effectiveZoom * 100)}%` : `${Math.round(value * 100)}%`)}
            />
            <Tooltip title="Zoom in (+)">
              <Button type="text" icon={<ZoomInOutlined />} aria-label="Zoom in" disabled={effectiveZoom >= ZOOM_STEPS.at(-1) - 0.01} onClick={() => stepZoom(1)} />
            </Tooltip>
          </div>

          <div className="pdf-viewer-group pdf-viewer-actions">
            <Tooltip title="Open in a new tab">
              <Button type="text" icon={<ExportOutlined />} href={fileUrl} target="_blank" rel="noreferrer" aria-label="Open in a new tab" />
            </Tooltip>
            {downloadUrl && (
              <Button icon={<DownloadOutlined />} href={downloadUrl}>
                <span className="pdf-viewer-download-label">Download</span>
              </Button>
            )}
          </div>
        </div>

        <div className="pdf-viewer-stage" ref={setStage} onScroll={onScroll}>
          {failed ? (
            <Result
              status="warning"
              title="This document could not be shown"
              subTitle="Download it to open it on this computer."
              extra={
                downloadUrl && (
                  <Button type="primary" icon={<DownloadOutlined />} href={downloadUrl}>
                    Download
                  </Button>
                )
              }
            />
          ) : (
            <Document
              file={fileUrl}
              options={DOCUMENT_OPTIONS}
              onLoadSuccess={onLoadSuccess}
              onLoadError={() => setFailed(true)}
              loading={
                <div className="pdf-viewer-status">
                  <Spin />
                  <span>Loading document…</span>
                </div>
              }
              className="pdf-viewer-document"
            >
              {containerWidth > 0 &&
                Array.from({ length: numPages }, (_, index) => (
                  <div
                    key={index}
                    ref={(element) => {
                      pageRefs.current[index] = element
                    }}
                    className="pdf-viewer-page"
                    style={{ marginBottom: PAGE_GAP }}
                  >
                    <Page
                      pageNumber={index + 1}
                      width={pageWidth}
                      loading={<div className="pdf-viewer-page-placeholder" style={{ width: pageWidth, height: pageWidth * 1.4 }} />}
                    />
                  </div>
                ))}
            </Document>
          )}
        </div>
      </div>
    </Modal>
  )
}
