import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'

process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud'
process.env.CLOUDINARY_API_KEY = 'test-key'
process.env.CLOUDINARY_API_SECRET = 'test-secret'
const { createCloudinaryUploadSignature, deleteCloudinaryImage } = await import(
    './cloudinary'
)

describe('Cloudinary signed uploads and deletions', () => {
    it('signs optimized upload parameters with the API secret', () => {
        const upload = createCloudinaryUploadSignature()
        const expectedSignature = createHash('sha1')
            .update(
                [
                    `allowed_formats=${upload.allowedFormats}`,
                    `folder=${upload.folder}`,
                    `timestamp=${upload.timestamp}`,
                    `transformation=${upload.transformation}`,
                ].join('&') + 'test-secret',
            )
            .digest('hex')

        assert.equal(upload.cloudName, 'test-cloud')
        assert.equal(upload.apiKey, 'test-key')
        assert.equal(upload.transformation, 'c_limit,w_1600,q_auto')
        assert.equal(upload.signature, expectedSignature)
    })

    it('only destroys images inside the listing upload folder', async () => {
        await assert.rejects(
            deleteCloudinaryImage('someone-elses/photo'),
            /Invalid image publicId/,
        )

        const originalFetch = globalThis.fetch
        let body: URLSearchParams | undefined
        globalThis.fetch = async (_input, init) => {
            body = new URLSearchParams(String(init?.body))
            return new Response(null, { status: 200 })
        }
        try {
            await deleteCloudinaryImage('rentit/listings/photo-1')
        } finally {
            globalThis.fetch = originalFetch
        }
        assert.equal(body?.get('public_id'), 'rentit/listings/photo-1')
        assert.equal(body?.get('api_key'), 'test-key')
        assert.match(body?.get('signature') ?? '', /^[a-f0-9]{40}$/)
    })
})
