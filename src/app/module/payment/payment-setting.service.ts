import httpStatus from 'http-status'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'

type PaymentAmounts = {
    CONTACT_ACCESS: string
    BOOKING_DEPOSIT: string
}

const toAmount = (value: { toFixed(digits: number): string }) =>
    value.toFixed(2)

const normalize = (setting: {
    contactAccessFee: { toFixed(digits: number): string }
    bookingDeposit: { toFixed(digits: number): string }
}): PaymentAmounts => ({
    CONTACT_ACCESS: toAmount(setting.contactAccessFee),
    BOOKING_DEPOSIT: toAmount(setting.bookingDeposit),
})

const getPaymentAmounts = async (): Promise<PaymentAmounts> => {
    const setting = await prisma.paymentSetting.findUnique({ where: { id: 1 } })
    if (!setting) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Payment amounts are not configured. An admin must set them first.',
        )
    }
    return normalize(setting)
}

const getPaymentSettings = async () => {
    const setting = await prisma.paymentSetting.findUnique({
        where: { id: 1 },
    })
    if (!setting) {
        return {
            contactAccessFee: null,
            bookingDeposit: null,
            updatedAt: null,
        }
    }
    return {
        contactAccessFee: toAmount(setting.contactAccessFee),
        bookingDeposit: toAmount(setting.bookingDeposit),
        updatedAt: setting.updatedAt,
    }
}

const updatePaymentSettings = async (input: {
    contactAccessFee?: string
    bookingDeposit?: string
}) => {
    const existing = await prisma.paymentSetting.findUnique({
        where: { id: 1 },
    })
    if (
        !existing &&
        (input.contactAccessFee === undefined ||
            input.bookingDeposit === undefined)
    ) {
        throw new HttpError(
            httpStatus.BAD_REQUEST,
            'Both contactAccessFee and bookingDeposit are required for first-time setup',
        )
    }
    const setting = await prisma.paymentSetting.upsert({
        where: { id: 1 },
        create: {
            id: 1,
            // First-time setup is validated above, so both values exist here.
            contactAccessFee: input.contactAccessFee as string,
            bookingDeposit: input.bookingDeposit as string,
        },
        update: {
            ...(input.contactAccessFee !== undefined
                ? { contactAccessFee: input.contactAccessFee }
                : {}),
            ...(input.bookingDeposit !== undefined
                ? { bookingDeposit: input.bookingDeposit }
                : {}),
        },
    })
    return {
        contactAccessFee: toAmount(setting.contactAccessFee),
        bookingDeposit: toAmount(setting.bookingDeposit),
        updatedAt: setting.updatedAt,
    }
}

export const PaymentSettingService = {
    getPaymentAmounts,
    getPaymentSettings,
    updatePaymentSettings,
}
