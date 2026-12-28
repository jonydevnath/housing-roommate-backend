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
    '/:id/contact',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.getListingContact,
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
router.post(
    '/:id/images',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.addListingImage,
)
router.delete(
    '/:id/images/:imageId',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.deleteListingImage,
)
router.post(
    '/:id/confirm-availability',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.confirmAvailability,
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
router.delete(
    '/:id',
    auth(Role.LANDLORD, Role.TENANT),
    ListingController.deleteListing,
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
