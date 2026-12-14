import { Suspense, lazy, useState } from 'react'
import { Button, Empty, Image, Modal, Spin, Typography } from 'antd'
import { DownloadOutlined, FilePdfOutlined } from '@ant-design/icons'
import { documentUrl, nominationFormUrl } from '../services/api'
import { documentTypeLabel, nominationCriteria } from '../utils/nominations'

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

// Opens the filled-in official nomination form (built by the server as a PDF) in the viewer.
export function NominationFormButton({ nominationId, ...buttonProps }) {
  const viewer = usePdfViewer()
  return (
    <>
      <Button icon={<FilePdfOutlined />} onClick={viewer.open} {...buttonProps}>
        Nomination form
      </Button>
      {viewer.render({
        title: `Nomination Form · No. ${nominationId}`,
        subtitle: 'Filled in from the nomination. The nominator’s name and e-signature come from EMIS.',
        fileUrl: nominationFormUrl(nominationId),
        downloadUrl: nominationFormUrl(nominationId, { download: true }),
      })}
    </>
  )
}

// A document's file name as a link that opens the file in a viewer instead of downloading it.
// PDFs open in the PDF viewer; pictures (older uploads) in a simple modal; other types offer the
// download only.
export function DocumentLink({ document }) {
  const [isOpen, setIsOpen] = useState(false)
  const viewer = usePdfViewer()
  const kind = previewKind(document)
  const criterion = nominationCriteria.find((item) => item.key === document.criterion)?.label

  if (kind === 'pdf') {
    return (
      <>
        <Typography.Link onClick={viewer.open}>{document.file_name}</Typography.Link>
        {viewer.render({
          title: document.file_name,
          subtitle: [document.doc_type && documentTypeLabel(document.doc_type), criterion].filter(Boolean).join(' · '),
          fileUrl: documentUrl(document.id, { inline: true }),
          downloadUrl: documentUrl(document.id),
        })}
      </>
    )
  }

  return (
    <>
      <Typography.Link onClick={() => setIsOpen(true)}>{document.file_name}</Typography.Link>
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
    </>
  )
}
