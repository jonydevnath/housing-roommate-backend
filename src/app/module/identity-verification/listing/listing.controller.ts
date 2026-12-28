import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { catchAsync } from '../../../utils/catchAsync'
import { HttpError } from '../../../utils/httpError'
import { sendResponse } from '../../../utils/sendResponse'
import type { IRequestUser } from '../../auth/auth.interface'
import { PaymentService } from '../../payment/payment.service'
import { ListingService } from './listing.service'
import {
    addListingImageSchema,
    createListingSchema,
    favoriteQuerySchema,
    listingIdSchema,
    listingImageIdSchema,
    listingQuerySchema,
    myListingsQuerySchema,
    reactivateListingSchema,
    reviewListingSchema,
    reviewQueueQuerySchema,
    updateListingSchema,
} from './listing.validation'

const getRequestUser = (req: Request): IRequestUser => {
    if (!req.user) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Authentication is required',
        )
    }
    return req.user
}

const getPublicListings = catchAsync(async (req: Request, res: Response) => {
    const query = listingQuerySchema.parse(req.query)
    const result = await ListingService.getPublicListings(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listings fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const getPublicListing = catchAsync(async (req: Request, res: Response) => {
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.getPublicListing(id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing fetched successfully',
        data: result,
    })
})

const getListingContact = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await PaymentService.getListingContact(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing contact details fetched successfully',
        data: result,
    })
})

const getMyListings = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const query = myListingsQuerySchema.parse(req.query)
    const result = await ListingService.getMyListings(user.userId, query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Your listings fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const getMyFavorites = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const query = favoriteQuerySchema.parse(req.query)
    const result = await ListingService.getMyFavorites(user.userId, query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Your saved listings fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const addFavorite = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.addFavorite(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing saved successfully',
        data: result,
    })
})

const removeFavorite = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.removeFavorite(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Saved listing removed successfully',
        data: result,
    })
})

const getReviewQueue = catchAsync(async (req: Request, res: Response) => {
    const query = reviewQueueQuerySchema.parse(req.query)
    const result = await ListingService.getReviewQueue(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing review queue fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const createListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const payload = createListingSchema.parse(req.body)
    const result = await ListingService.createListing(user.userId, payload)
    sendResponse(res, {
        statusCode: httpStatus.CREATED,
        success: true,
        message: 'Listing submitted for admin review',
        data: result,
    })
})

const addListingImage = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const payload = addListingImageSchema.parse(req.body)
    const result = await ListingService.addListingImage(
        user.userId,
        id,
        payload,
    )
    sendResponse(res, {
        statusCode: httpStatus.CREATED,
        success: true,
        message: 'Image added',
        data: result,
    })
})

const deleteListingImage = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id, imageId } = listingImageIdSchema.parse(req.params)
    const result = await ListingService.deleteListingImage(
        user.userId,
        id,
        imageId,
    )
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Image deleted',
        data: result,
    })
})

const deleteListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.deleteListing(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing deleted',
        data: result,
    })
})

const confirmAvailability = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.confirmAvailability(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing availability confirmed',
        data: result,
    })
})

const updateListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const payload = updateListingSchema.parse(req.body)
    const result = await ListingService.updateListing(user.userId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing updated and submitted for review',
        data: result,
    })
})

const deactivateListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const result = await ListingService.deactivateListing(user.userId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing deactivated successfully',
        data: result,
    })
})

const reactivateListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const payload = reactivateListingSchema.parse(req.body ?? {})
    const result = await ListingService.reactivateListing(
        user.userId,
        id,
        payload.reason,
    )
    const refundPending =
        'reactivationPending' in result && result.reactivationPending
    sendResponse(res, {
        statusCode: refundPending ? httpStatus.ACCEPTED : httpStatus.OK,
        success: true,
        message: refundPending
            ? 'Refund is pending; the listing will reopen after Stripe confirms it'
            : 'Listing reactivation completed',
        data: result,
    })
})

const reviewListing = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const { id } = listingIdSchema.parse(req.params)
    const payload = reviewListingSchema.parse(req.body)
    const result = await ListingService.reviewListing(user.userId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing review completed',
        data: result,
    })
})

export const ListingController = {
    getPublicListings,
    getPublicListing,
    getListingContact,
    getMyListings,
    getMyFavorites,
    addFavorite,
    removeFavorite,
    getReviewQueue,
    createListing,
    addListingImage,
    deleteListingImage,
    deleteListing,
    confirmAvailability,
    updateListing,
    deactivateListing,
    reactivateListing,
    reviewListing,
}
