import { NextRequest, NextResponse } from 'next/server'
import { isValidUploadFolder, uploadFile } from '@/lib/uploads'
import { auth } from '@clerk/nextjs/server'

export async function POST(req: NextRequest) {
  try {
    const { userId, orgId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!orgId) {
      return NextResponse.json({ error: 'Organization required' }, { status: 403 })
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null
    const category = formData.get('folder')
    const categoryFolder = typeof category === 'string' ? category : 'general'
    const folder = `${orgId.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}/${categoryFolder
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/^-+|-+$/g, '') || 'general'}`

    if (!isValidUploadFolder(categoryFolder)) {
      return NextResponse.json({ error: 'Invalid upload folder' }, { status: 400 })
    }

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const result = await uploadFile(file, { folder })
    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 500 })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('Upload API error:', error)
    return NextResponse.json({ error: 'Failed to upload file' }, { status: 500 })
  }
}
