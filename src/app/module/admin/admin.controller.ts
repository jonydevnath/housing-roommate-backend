import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { catchAsync } from '../../utils/catchAsync'
import { HttpError } from '../../utils/httpError'
import { sendResponse } from '../../utils/sendResponse'
import { ListingService } from '../identity-verification/listing/listing.service'
import {
    adminListingsQuerySchema,
    listingIdSchema,
    reviewListingSchema,
} from '../identity-verification/listing/listing.validation'
import { PaymentService } from '../payment/payment.service'
import {
    adminContactAccessComplaintsQuerySchema,
    contactAccessComplaintIdSchema,
    reviewContactAccessComplaintSchema,
} from '../payment/payment.validation'
import { AdminService } from './admin.service'
import {
    adminAuditQuerySchema,
    adminUserQuerySchema,
    citiesQuerySchema,
    cityIdSchema,
    createCitySchema,
    reviewUserSchema,
    updateCitySchema,
    updatePaymentSettingsSchema,
    updateUserStatusSchema,
    userIdSchema,
} from './admin.validation'
import { PaymentSettingService } from '../payment/payment-setting.service'

const getAdminId = (req: Request) => {
    if (!req.user) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Authentication is required',
        )
    }
    return req.user.userId
}

const getUsers = catchAsync(async (req: Request, res: Response) => {
    const query = adminUserQuerySchema.parse(req.query)
    const result = await AdminService.getUsers(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Users fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const reviewUser = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const { id } = userIdSchema.parse(req.params)
    const payload = reviewUserSchema.parse(req.body)
    const result = await AdminService.reviewUser(adminId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: `User ${payload.status === 'ACTIVE' ? 'approved' : 'rejected'} successfully`,
        data: result,
    })
})

const updateUserStatus = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const { id } = userIdSchema.parse(req.params)
    const payload = updateUserStatusSchema.parse(req.body)
    const result = await AdminService.updateUserStatus(adminId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: `User ${payload.status === 'ACTIVE' ? 'reactivated' : 'suspended'} successfully`,
        data: result,
    })
})

const getListings = catchAsync(async (req: Request, res: Response) => {
    const query = adminListingsQuerySchema.parse(req.query)
    const result = await ListingService.getAdminListings(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listings fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const updateListingStatus = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const { id } = listingIdSchema.parse(req.params)
    const payload = reviewListingSchema.parse(req.body)
    const result = await ListingService.reviewListing(adminId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Listing status updated successfully',
        data: result,
    })
})

const getAuditLogs = catchAsync(async (req: Request, res: Response) => {
    const query = adminAuditQuerySchema.parse(req.query)
    const result = await AdminService.getAuditLogs(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Admin audit logs fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const getPaymentSettings = catchAsync(async (_req: Request, res: Response) => {
    const result = await PaymentSettingService.getPaymentSettings()
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Payment settings fetched successfully',
        data: result,
    })
})

const updatePaymentSettings = catchAsync(
    async (req: Request, res: Response) => {
        const payload = updatePaymentSettingsSchema.parse(req.body)
        const result =
            await PaymentSettingService.updatePaymentSettings(payload)
        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: 'Payment settings updated successfully',
            data: result,
        })
    },
)

const getContactAccessReports = catchAsync(
    async (req: Request, res: Response) => {
        const query = adminContactAccessComplaintsQuerySchema.parse(req.query)
        const result = await PaymentService.getContactAccessReports(query)
        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: 'Contact access reports fetched successfully',
            data: result.data,
            meta: result.meta,
        })
    },
)

const reviewContactAccessReport = catchAsync(
    async (req: Request, res: Response) => {
        const adminId = getAdminId(req)
        const { id } = contactAccessComplaintIdSchema.parse(req.params)
        const input = reviewContactAccessComplaintSchema.parse(req.body)
        const result = await PaymentService.reviewContactAccessReport(
            adminId,
            id,
            input,
        )
        sendResponse(res, {
            statusCode:
                result.status === 'REFUND_PENDING'
                    ? httpStatus.ACCEPTED
                    : httpStatus.OK,
            success: true,
            message:
                input.decision === 'REJECT'
                    ? 'Complaint rejected'
                    : result.status === 'REFUNDED'
                      ? 'Refund completed'
                      : 'Refund approved; Stripe processing is underway',
            data: result,
        })
    },
)

const getCities = catchAsync(async (req: Request, res: Response) => {
    const query = citiesQuerySchema.parse(req.query)
    const result = await AdminService.getCities(query)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Cities fetched successfully',
        data: result.data,
        meta: result.meta,
    })
})

const getCity = catchAsync(async (req: Request, res: Response) => {
    const { id } = cityIdSchema.parse(req.params)
    const result = await AdminService.getCity(id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'City fetched successfully',
        data: result,
    })
})

const createCity = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const payload = createCitySchema.parse(req.body)
    const result = await AdminService.createCity(adminId, payload)
    sendResponse(res, {
        statusCode: httpStatus.CREATED,
        success: true,
        message: 'City created successfully',
        data: result,
    })
})

const updateCity = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const { id } = cityIdSchema.parse(req.params)
    const payload = updateCitySchema.parse(req.body)
    const result = await AdminService.updateCity(adminId, id, payload)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'City updated successfully',
        data: result,
    })
})

const deleteCity = catchAsync(async (req: Request, res: Response) => {
    const adminId = getAdminId(req)
    const { id } = cityIdSchema.parse(req.params)
    const result = await AdminService.deleteCity(adminId, id)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'City deleted successfully',
        data: result,
    })
})

export const AdminController = {
    getUsers,
    reviewUser,
    updateUserStatus,
    getListings,
    updateListingStatus,
    getAuditLogs,
    getPaymentSettings,
    updatePaymentSettings,
    getContactAccessReports,
    reviewContactAccessReport,
    getCities,
    getCity,
    createCity,
    updateCity,
    deleteCity,
}
