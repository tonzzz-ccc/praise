import { useState } from 'react'
import { Button, Empty, Image, Modal, Typography } from 'antd'
import { DownloadOutlined, FilePdfOutlined } from '@ant-design/icons'
import { documentUrl, nominationFormUrl } from '../services/api'

const IMAGE_TYPES = ['image/jpeg', 'image/png']

function previewKind(document) {
  if (document.mime_type === 'application/pdf') return 'pdf'
  if (IMAGE_TYPES.includes(document.mime_type)) return 'image'
  return null
}

// Opens the filled-in official nomination form (built by the server as a PDF) in a viewer.
export function NominationFormButton({ nominationId, ...buttonProps }) {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <>
      <Button icon={<FilePdfOutlined />} onClick={() => setIsOpen(true)} {...buttonProps}>
        Nomination form
      </Button>
      <Modal
        open={isOpen}
        title={`Nomination Form, No. ${nominationId}`}
        width={960}
        centered
        destroyOnHidden
        onCancel={() => setIsOpen(false)}
        footer={[
          <Button key="download" icon={<DownloadOutlined />} href={nominationFormUrl(nominationId, { download: true })}>
            Download
          </Button>,
          <Button key="close" type="primary" onClick={() => setIsOpen(false)}>
            Close
          </Button>,
        ]}
      >
        <iframe
          title={`Nomination form No. ${nominationId}`}
          src={nominationFormUrl(nominationId)}
          style={{ width: '100%', height: '75vh', border: 0, borderRadius: 8 }}
        />
      </Modal>
    </>
  )
}

// A document's file name as a link that opens the file in a viewer instead of downloading it.
// PDFs and pictures are shown in the modal; other types (older Word or Excel uploads) offer the
// download only.
export function DocumentLink({ document }) {
  const [isOpen, setIsOpen] = useState(false)
  const kind = previewKind(document)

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
        {kind === 'pdf' && (
          <iframe
            title={document.file_name}
            src={documentUrl(document.id, { inline: true })}
            style={{ width: '100%', height: '75vh', border: 0, borderRadius: 8 }}
          />
        )}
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
