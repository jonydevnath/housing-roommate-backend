import app from './app'
import config from './app/config'
import { prisma } from './app/lib/prisma'
import { ListingService } from './app/module/identity-verification/listing/listing.service'
import { PaymentService } from './app/module/payment/payment.service'

const PORT = config.port

const main = async () => {
    try {
        await prisma.$connect()
        console.log('Connected to the database successfully.')
        app.listen(PORT, () => {
            console.log(`Server is running on port ${PORT}`)
        })
        if (!config.resend_api_key || !config.resend_from_email) {
            console.warn(
                'Availability reminder emails are disabled; configure RESEND_API_KEY and RESEND_FROM_EMAIL.',
            )
        }
        const maintenance = setInterval(() => {
            void PaymentService.processMaintenance().catch((error: unknown) => {
                console.error('Payment maintenance failed:', error)
            })
            void ListingService.processAvailabilityMaintenance().catch(
                (error: unknown) => {
                    console.error(
                        'Listing availability maintenance failed:',
                        error,
                    )
                },
            )
            void ListingService.processExpirationMaintenance().catch(
                (error: unknown) => {
                    console.error(
                        'Listing expiration maintenance failed:',
                        error,
                    )
                },
            )
        }, 60_000)
        maintenance.unref()
    } catch (error) {
        console.error('Error starting the server:', error)
        await prisma.$disconnect()
        process.exit(1)
    }
}

main()
