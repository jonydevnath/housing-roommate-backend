import { createHmac, timingSafeEqual } from 'node:crypto'
import httpStatus from 'http-status'
import {
    IdentityVerificationStatus,
    UserStatus,
} from '../../../generated/prisma/enums'
import config from '../../config'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'
import {
    diditSessionResponseSchema,
    diditWebhookSchema,
} from './identity-verification.validation'

const requireDiditConfig = () => {
    if (!config.didit_api_key || !config.didit_workflow_id) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Didit session configuration is missing',
        )
    }
}

const startVerification = async (userId: string) => {
    requireDiditConfig()

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, status: true },
    })
    if (
        !user ||
        (user.status !== UserStatus.ACTIVE &&
            user.status !== UserStatus.PENDING_REVIEW)
    ) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'This account cannot start identity verification',
        )
    }

    const latestVerification = await prisma.identityVerification.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
            status: true,
            providerReference: true,
            hostedUrl: true,
            expiresAt: true,
        },
    })

    if (latestVerification?.status === IdentityVerificationStatus.VERIFIED) {
        return {
            sessionId: latestVerification.providerReference,
            status: latestVerification.status,
            alreadyVerified: true,
            url: null,
        }
    }
    if (
        latestVerification?.status === IdentityVerificationStatus.PENDING &&
        latestVerification.hostedUrl &&
        (!latestVerification.expiresAt ||
            latestVerification.expiresAt > new Date())
    ) {
        return {
            status: latestVerification.status,
            sessionId: latestVerification.providerReference,
            alreadyVerified: false,
            url: latestVerification.hostedUrl,
        }
    }

    let response: globalThis.Response
    try {
        response = await fetch('https://verification.didit.me/v3/session/', {
            method: 'POST',
            headers: {
                'x-api-key': config.didit_api_key,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                workflow_id: config.didit_workflow_id,
                vendor_data: user.id,
                contact_details: { email: user.email },
                language: 'en',
            }),
            signal: AbortSignal.timeout(15_000),
        })
    } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError') {
            throw new HttpError(
                httpStatus.GATEWAY_TIMEOUT,
                'Didit session request timed out',
            )
        }
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Could not connect to Didit',
        )
    }

    if (!response.ok) {
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Didit could not create a verification session',
        )
    }

    let responseBody: unknown
    try {
        responseBody = await response.json()
    } catch {
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Didit returned an invalid session response',
        )
    }
    const parsedResponse = diditSessionResponseSchema.safeParse(responseBody)
    if (!parsedResponse.success) {
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Didit returned an invalid session response',
        )
    }

    const session = parsedResponse.data
    const verification = await prisma.identityVerification.upsert({
        where: { providerReference: session.session_id },
        create: {
            userId,
            providerReference: session.session_id,
            hostedUrl: session.url,
            expiresAt: session.expires_at ? new Date(session.expires_at) : null,
            status: IdentityVerificationStatus.PENDING,
        },
        update: {},
        select: {
            userId: true,
            providerReference: true,
            status: true,
            hostedUrl: true,
        },
    })

    if (verification.userId !== userId) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Verification session is already linked to another account',
        )
    }

    return {
        sessionId: verification.providerReference,
        status: verification.status,
        alreadyVerified:
            verification.status === IdentityVerificationStatus.VERIFIED,
        url:
            verification.status === IdentityVerificationStatus.PENDING
                ? verification.hostedUrl
                : null,
    }
}

const getMyVerification = async (userId: string) => {
    const verification = await prisma.identityVerification.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
            id: true,
            status: true,
            providerReference: true,
            hostedUrl: true,
            expiresAt: true,
            verifiedAt: true,
            createdAt: true,
        },
    })
    if (!verification) {
        return null
    }
    return {
        ...verification,
        hostedUrl:
            verification.status === IdentityVerificationStatus.PENDING
                ? verification.hostedUrl
                : null,
    }
}

const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(sortKeys)
    }
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([key, item]) => [key, sortKeys(item)]),
        )
    }
    return value
}

export const diditSignature = (body: unknown, secret: string) =>
    createHmac('sha256', secret)
        .update(JSON.stringify(sortKeys(body)), 'utf8')
        .digest('hex')

const signaturesMatch = (expected: string, actual: string | undefined) => {
    if (!actual || !/^[a-f\d]{64}$/i.test(actual)) {
        return false
    }
    const expectedBytes = Buffer.from(expected, 'hex')
    const actualBytes = Buffer.from(actual, 'hex')
    return (
        expectedBytes.length === actualBytes.length &&
        timingSafeEqual(expectedBytes, actualBytes)
    )
}

const verifyWebhookSignature = (
    body: unknown,
    timestamp: string | undefined,
    signatures: (string | undefined)[],
) => {
    if (!config.didit_webhook_secret) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Didit webhook secret is not configured',
        )
    }
    if (!timestamp || !/^\d+$/.test(timestamp)) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Missing or invalid Didit timestamp',
        )
    }
    const sentAt = Number(timestamp)
    if (
        !Number.isSafeInteger(sentAt) ||
        Math.abs(Date.now() / 1000 - sentAt) > 300
    ) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Didit webhook timestamp is expired',
        )
    }

    const expected = diditSignature(body, config.didit_webhook_secret)
    if (!signatures.some((signature) => signaturesMatch(expected, signature))) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Invalid Didit webhook signature',
        )
    }
}

const receiveWebhook = async (
    rawBody: Buffer,
    headers: {
        timestamp?: string
        signature?: string
        previousSignature?: string
    },
) => {
    let body: unknown
    try {
        body = JSON.parse(rawBody.toString('utf8'))
    } catch {
        throw new HttpError(httpStatus.BAD_REQUEST, 'Invalid JSON webhook body')
    }

    verifyWebhookSignature(body, headers.timestamp, [
        headers.signature,
        headers.previousSignature,
    ])
    const event = diditWebhookSchema.parse(body)
    if (headers.timestamp !== String(event.timestamp)) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Didit webhook timestamp does not match its signed payload',
        )
    }

    if (event.webhook_type !== 'status.updated' || !event.session_id) {
        return { processed: false }
    }

    const status =
        event.status === 'Approved'
            ? IdentityVerificationStatus.VERIFIED
            : ['Declined', 'Abandoned', 'Expired', 'Kyc Expired'].includes(
                    event.status,
                )
              ? IdentityVerificationStatus.FAILED
              : IdentityVerificationStatus.PENDING
    const eventAt = new Date(event.created_at * 1000)

    await prisma.identityVerification.updateMany({
        where: {
            providerReference: event.session_id,
            ...(event.vendor_data ? { userId: event.vendor_data } : {}),
            OR: [{ lastEventAt: null }, { lastEventAt: { lte: eventAt } }],
        },
        data: {
            status,
            verifiedAt:
                status === IdentityVerificationStatus.VERIFIED ? eventAt : null,
            lastEventAt: eventAt,
        },
    })

    return { processed: true }
}

export const IdentityVerificationService = {
    startVerification,
    getMyVerification,
    receiveWebhook,
}
