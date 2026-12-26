import { describe, expect, it } from 'vitest'
import { isValidUploadFolder, uploadFile } from '@/lib/uploads'

describe('upload folder validation', () => {
  it('rejects path traversal folders before writing files', async () => {
    const file = new File(['test'], 'test.csv', { type: 'text/csv' })

    await expect(uploadFile(file, { folder: '../../public' })).resolves.toEqual({
      success: false,
      error: 'Invalid upload folder',
    })
  })

  it('accepts organization and category folder prefixes', () => {
    expect(isValidUploadFolder('org_123/documents')).toBe(true)
  })

  it('rejects traversal and empty nested segments', () => {
    expect(isValidUploadFolder('../../public')).toBe(false)
    expect(isValidUploadFolder('org//documents')).toBe(false)
  })
})
