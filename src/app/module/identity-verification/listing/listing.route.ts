import { Router } from 'express'
import { Role } from '../../../../generated/prisma/enums'
import { auth } from '../../../middleware/checkAuth'
import { ListingController } from './listing.controller'

const router = Router()

router.get('/', ListingController.getPublicListings)
router.get(
    '/mine',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.getMyListings,
)
router.get(
    '/favorites',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.getMyFavorites,
)
router.get(
    '/admin/review-queue',
    auth(Role.ADMIN),
    ListingController.getReviewQueue,
)
router.post(
    '/',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.createListing,
)
router.put(
    '/:id/favorite',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.addFavorite,
)
router.delete(
    '/:id/favorite',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.removeFavorite,
)
router.get('/:id', ListingController.getPublicListing)
router.patch(
    '/:id',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.updateListing,
)
router.post(
    '/:id/deactivate',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.deactivateListing,
)
router.post(
    '/:id/reactivate',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.reactivateListing,
)
router.patch('/:id/review', auth(Role.ADMIN), ListingController.reviewListing)

export const ListingRoutes = router
