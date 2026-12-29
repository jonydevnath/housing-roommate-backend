import cookieParser from 'cookie-parser'
import cors from 'cors'
import express, { type Application, type Request, type Response } from 'express'
import httpStatus from 'http-status'
import config from './app/config'
import { globalErrorHandler } from './app/middleware/globalErrorHandler'
import { notFound } from './app/middleware/notFound'
import { AdminRoutes, CityRoutes } from './app/module/admin/admin.route'
import { AuthRoutes } from './app/module/auth/auth.route'
import {
    DiditWebhookRoutes,
    IdentityVerificationRoutes,
} from './app/module/identity-verification/identity-verification.route'
import { ListingRoutes } from './app/module/identity-verification/listing/listing.route'
import { BookingRoutes } from './app/module/payment/booking.route'
import {
    PaymentRoutes,
    StripeWebhookRoutes,
} from './app/module/payment/payment.route'
import { UploadRoutes } from './app/module/upload/upload.route'

// import { AuthRoutes } from './app/module/auth/auth.route'

const app: Application = express()

app.use(
    cors({
        origin: config.frontend_url,
        credentials: true,
    }),
)

app.use(
    '/api/v1/webhooks/didit',
    express.raw({ type: 'application/json', limit: '5mb' }),
    DiditWebhookRoutes,
)
app.use(
    '/api/v1/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '5mb' }),
    StripeWebhookRoutes,
)

// Enable URL-encoded form data parsing
app.use(express.urlencoded({ extended: true }))

// Middleware to parse JSON bodies
app.use(express.json())
app.use(cookieParser())

app.use('/api/v1/auth', AuthRoutes)
app.use('/api/v1/admin', AdminRoutes)
app.use('/api/v1/identity-verifications', IdentityVerificationRoutes)
app.use('/api/v1/listings', ListingRoutes)
app.use('/api/v1/cities', CityRoutes)
app.use('/api/v1/payments', PaymentRoutes)
app.use('/api/v1/bookings', BookingRoutes)
app.use('/api/v1/uploads', UploadRoutes)

// Basic route
app.get('/', async (req: Request, res: Response) => {
    res.status(httpStatus.OK).json({
        success: true,
        message: 'Welcome to Housing Roommate Backend',
    })
})

app.use(globalErrorHandler)
app.use(notFound)

export default app
