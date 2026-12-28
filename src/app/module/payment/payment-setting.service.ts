import { prisma } from '../../lib/prisma'
import { DEFAULT_PAYMENT_AMOUNTS } from './payment.rules'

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
    return setting ? normalize(setting) : { ...DEFAULT_PAYMENT_AMOUNTS }
}

const getPaymentSettings = async () => {
    const setting = await prisma.paymentSetting.upsert({
        where: { id: 1 },
        create: {
            id: 1,
            contactAccessFee: DEFAULT_PAYMENT_AMOUNTS.CONTACT_ACCESS,
            bookingDeposit: DEFAULT_PAYMENT_AMOUNTS.BOOKING_DEPOSIT,
        },
        update: {},
    })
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
    const current = await getPaymentSettings()
    const setting = await prisma.paymentSetting.upsert({
        where: { id: 1 },
        create: {
            id: 1,
            contactAccessFee:
                input.contactAccessFee ?? current.contactAccessFee,
            bookingDeposit: input.bookingDeposit ?? current.bookingDeposit,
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
