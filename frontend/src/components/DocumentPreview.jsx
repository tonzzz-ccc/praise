import { Suspense, lazy, useState } from 'react'
import { Button, Empty, Image, Modal, Spin, Typography } from 'antd'
import { DownloadOutlined, EyeOutlined, FileImageOutlined, FileOutlined, FilePdfOutlined } from '@ant-design/icons'
import { documentUrl, nominationFormUrl } from '../services/api'
import { formatBytes } from '../utils/format'
import { documentTypeLabel, nominationCriteria } from '../utils/nominations'
import './DocumentPreview.css'

// pdf.js is large, so the viewer is loaded the first time someone opens a PDF.
const PdfViewer = lazy(() => import('./PdfViewer'))

const IMAGE_TYPES = ['image/jpeg', 'image/png']

function previewKind(document) {
  if (document.mime_type === 'application/pdf') return 'pdf'
  if (IMAGE_TYPES.includes(document.mime_type)) return 'image'
  return null
}

// Opens a PDF in the viewer. The viewer is mounted on first open and kept, so closing animates.
function usePdfViewer() {
  const [isOpen, setIsOpen] = useState(false)
  const [hasOpened, setHasOpened] = useState(false)
  const open = () => {
    setHasOpened(true)
    setIsOpen(true)
  }
  const render = (props) =>
    hasOpened && (
      <Suspense
        fallback={
          <Modal open footer={null} closable={false} centered width={200}>
            <div style={{ textAlign: 'center', padding: 16 }}>
              <Spin />
            </div>
          </Modal>
        }
      >
        <PdfViewer open={isOpen} onClose={() => setIsOpen(false)} {...props} />
      </Suspense>
    )
  return { open, render }
}

// A button that opens a PDF built by the server in the viewer.
export function PdfButton({ title, subtitle, fileUrl, downloadUrl, children, ...buttonProps }) {
  const viewer = usePdfViewer()
  return (
    <>
      <Button icon={<FilePdfOutlined />} onClick={viewer.open} {...buttonProps}>
        {children}
      </Button>
      {viewer.render({ title, subtitle, fileUrl, downloadUrl })}
    </>
  )
}

// Opens the filled-in official nomination form in the viewer.
export function NominationFormButton({ nominationId, ...buttonProps }) {
  return (
    <PdfButton
      title={`Nomination Form · No. ${nominationId}`}
      subtitle="Filled in from the nomination. The nominator’s name and e-signature come from EMIS."
      fileUrl={nominationFormUrl(nominationId)}
      downloadUrl={nominationFormUrl(nominationId, { download: true })}
      {...buttonProps}
    >
      Nomination form
    </PdfButton>
  )
}

// Opens a document: PDFs in the PDF viewer, pictures (older uploads) in a simple modal, other types
// offer the download only. Returns the function to open it and the viewer to render.
function useDocumentViewer(document) {
  const [isOpen, setIsOpen] = useState(false)
  const viewer = usePdfViewer()
  const kind = previewKind(document)
  const criterion = nominationCriteria.find((item) => item.key === document.criterion)?.label

  if (kind === 'pdf') {
    return {
      kind,
      open: viewer.open,
      element: viewer.render({
        title: document.file_name,
        subtitle: [document.doc_type && documentTypeLabel(document.doc_type), criterion].filter(Boolean).join(' · '),
        fileUrl: documentUrl(document.id, { inline: true }),
        downloadUrl: documentUrl(document.id),
      }),
    }
  }

  return {
    kind,
    open: () => setIsOpen(true),
    element: (
      <Modal
        open={isOpen}
        title={document.file_name}
        width={kind ? 960 : 480}
        centered
        destroyOnHidden
        onCancel={() => setIsOpen(false)}
        footer={[
          <Button key="download" icon={<DownloadOutlined />} href={documentUrl(document.id)}>
            Download
          </Button>,
          <Button key="close" type="primary" onClick={() => setIsOpen(false)}>
            Close
          </Button>,
        ]}
      >
        {kind === 'image' && (
          <div style={{ textAlign: 'center' }}>
            <Image
              src={documentUrl(document.id, { inline: true })}
              alt={document.file_name}
              style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain' }}
            />
          </div>
        )}
        {!kind && <Empty description="This file type cannot be previewed. Download it to open it." />}
      </Modal>
    ),
  }
}

// A document's file name as a link that opens it (for tables and tight spaces).
export function DocumentLink({ document }) {
  const { open, element } = useDocumentViewer(document)
  return (
    <>
      <Typography.Link onClick={open}>{document.file_name}</Typography.Link>
      {element}
    </>
  )
}

const KIND_ICONS = { pdf: <FilePdfOutlined />, image: <FileImageOutlined /> }

// A document as a card: file icon, name, type and size, and a View cue. The whole card opens it.
export function DocumentCard({ document }) {
  const { kind, open, element } = useDocumentViewer(document)
  const meta = [document.doc_type && documentTypeLabel(document.doc_type), document.file_size && formatBytes(document.file_size)]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <button type="button" className={`doc-card doc-card-${kind ?? 'file'}`} onClick={open} title={`Open ${document.file_name}`}>
        <span className="doc-card-icon" aria-hidden>
          {KIND_ICONS[kind] ?? <FileOutlined />}
        </span>
        <span className="doc-card-text">
          <span className="doc-card-name">{document.file_name}</span>
          {meta && <span className="doc-card-meta">{meta}</span>}
        </span>
        <span className="doc-card-view">
          <EyeOutlined aria-hidden />
          <span>{kind ? 'View' : 'Open'}</span>
        </span>
      </button>
      {element}
    </>
  )
}
