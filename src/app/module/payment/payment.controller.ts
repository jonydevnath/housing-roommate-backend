import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { catchAsync } from '../../utils/catchAsync'
import { HttpError } from '../../utils/httpError'
import { sendResponse } from '../../utils/sendResponse'
import { PaymentService } from './payment.service'
import {
    bookingIdSchema,
    bookingListQuerySchema,
    createPaymentSchema,
    outcomeSchema,
    paymentIdSchema,
    reportContactAccessSchema,
    stripeReturnSchema,
} from './payment.validation'

const getUserId = (req: Request) => {
    if (!req.user) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Authentication is required',
        )
    }
    return req.user.userId
}

const createContactAccessPayment = catchAsync(
    async (req: Request, res: Response) => {
        const userId = getUserId(req)
        const input = createPaymentSchema.parse(req.body)
        const result = await PaymentService.createContactAccessPayment(
            userId,
            input.listingId,
        )
        sendResponse(res, {
            statusCode:
                result.alreadyPaid || ('reused' in result && result.reused)
                    ? httpStatus.OK
                    : httpStatus.CREATED,
            success: true,
            message: result.alreadyPaid
                ? 'Contact access is already paid'
                : 'Stripe checkout created',
            data: result,
        })
    },
)

const reportContactAccess = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const input = reportContactAccessSchema.parse(req.body)
    const result = await PaymentService.createContactAccessReport(userId, input)
    sendResponse(res, {
        statusCode: httpStatus.ACCEPTED,
        success: true,
        message: 'Complaint submitted for manual review',
        data: result,
    })
})

const createBookingPayment = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const input = createPaymentSchema.parse(req.body)
    const result = await PaymentService.createBookingPayment(
        userId,
        input.listingId,
    )
    sendResponse(res, {
        statusCode: httpStatus.CREATED,
        success: true,
        message: 'Booking deposit checkout created',
        data: result,
    })
})

const getPayment = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const { id } = paymentIdSchema.parse(req.params)
    const result = await PaymentService.getPayment(userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Payment status fetched successfully',
        data: result,
    })
})

const stripeReturn = catchAsync(async (req: Request, res: Response) => {
    const input = stripeReturnSchema.parse(req.query)
    const result = await PaymentService.processStripeReturn(input)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Stripe return processed',
        data: result,
    })
})

const stripeWebhook = catchAsync(async (req: Request, res: Response) => {
    const payload = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body ?? {}))
    const result = await PaymentService.processStripeWebhook(
        payload,
        req.header('stripe-signature') ?? undefined,
    )
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Stripe webhook processed',
        data: result,
    })
})

const getMyBookings = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const query = bookingListQuerySchema.parse(req.query)
    const result = await PaymentService.getMyBookings(userId, query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Your bookings fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const getBooking = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const { id } = bookingIdSchema.parse(req.params)
    const result = await PaymentService.getBookingView(id, userId)
    if (!result) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Booking not found')
    }
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Booking fetched successfully',
        data: result,
    })
})

const submitBookingOutcome = catchAsync(async (req: Request, res: Response) => {
    const userId = getUserId(req)
    const { id } = bookingIdSchema.parse(req.params)
    const input = outcomeSchema.parse(req.body)
    const result = await PaymentService.submitBookingOutcome(userId, id, input)
    sendResponse(res, {
        statusCode: httpStatus.ACCEPTED,
        success: true,
        message: 'Booking outcome recorded; refund is being processed',
        data: result,
    })
})

export const PaymentController = {
    createContactAccessPayment,
    reportContactAccess,
    createBookingPayment,
    getPayment,
    stripeReturn,
    stripeWebhook,
    getMyBookings,
    getBooking,
    submitBookingOutcome,
}
