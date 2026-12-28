import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    HouseholdType,
    ListingStatus,
    ListingType,
    Role,
} from '../../../../generated/prisma/enums'
import { canCreateListing } from './listing.permissions'
import {
    addListingImageSchema,
    adminListingsQuerySchema,
    createListingSchema,
    favoriteQuerySchema,
    listingIdSchema,
    listingQuerySchema,
    updateListingSchema,
} from './listing.validation'

const validListing = {
    cityId: '00000000-0000-4000-8000-000000000000',
    title: 'Family flat near the city center',
    description: 'A clean, available flat suitable for a family.',
    type: ListingType.ENTIRE_UNIT,
    audience: HouseholdType.FAMILY,
    monthlyRent: '25000.00',
    address: '123 Example Road, Dhaka',
    googleMapsUrl: 'https://maps.google.com/?q=Dhaka',
}

describe('listing request validation', () => {
    it('accepts the family and bachelor audiences with valid listing details', () => {
        for (const audience of [HouseholdType.FAMILY, HouseholdType.BACHELOR]) {
            assert.equal(
                createListingSchema.safeParse({ ...validListing, audience })
                    .success,
                true,
            )
        }
    })

    it('rejects invalid rent values and non-Google Maps links', () => {
        assert.equal(
            createListingSchema.safeParse({
                ...validListing,
                monthlyRent: '-1',
            }).success,
            false,
        )
        assert.equal(
            createListingSchema.safeParse({
                ...validListing,
                googleMapsUrl: 'https://example.com/flat',
            }).success,
            false,
        )
    })

    it('defaults public browsing to page one and ten results', () => {
        assert.deepEqual(listingQuerySchema.parse({ audience: 'BACHELOR' }), {
            page: 1,
            limit: 10,
            audience: HouseholdType.BACHELOR,
            sortBy: 'createdAt',
            sortOrder: 'desc',
        })
    })

    it('rejects reversed rent ranges and empty listing updates', () => {
        assert.equal(
            listingQuerySchema.safeParse({ minRent: '30000', maxRent: '20000' })
                .success,
            false,
        )
        assert.equal(updateListingSchema.safeParse({}).success, false)
    })

    it('validates paginated favorites and listing IDs', () => {
        assert.deepEqual(favoriteQuerySchema.parse({}), { page: 1, limit: 10 })
        assert.equal(
            favoriteQuerySchema.safeParse({ limit: 101 }).success,
            false,
        )
        assert.equal(
            listingIdSchema.safeParse({ id: 'not-a-uuid' }).success,
            false,
        )
    })

    it('accepts only listing-folder Cloudinary public IDs', () => {
        assert.equal(
            addListingImageSchema.safeParse({
                url: 'https://res.cloudinary.com/demo/image/upload/rentit/listings/photo-1.jpg',
                publicId: 'rentit/listings/photo-1',
            }).success,
            true,
        )
        assert.equal(
            addListingImageSchema.safeParse({
                url: 'https://res.cloudinary.com/demo/image/upload/other/photo-1.jpg',
                publicId: 'other/photo-1',
            }).success,
            false,
        )
    })

    it('allows admins to filter listings by moderation status', () => {
        assert.deepEqual(
            adminListingsQuerySchema.parse({ status: ListingStatus.SUSPENDED }),
            {
                page: 1,
                limit: 10,
                status: ListingStatus.SUSPENDED,
                sortBy: 'createdAt',
                sortOrder: 'desc',
            },
        )
    })

    it('allows tenant-hosted roommate listings but requires landlord access for entire units', () => {
        assert.equal(
            canCreateListing([Role.TENANT], ListingType.ROOMMATE),
            true,
        )
        assert.equal(
            canCreateListing([Role.TENANT], ListingType.ENTIRE_UNIT),
            false,
        )
        assert.equal(
            canCreateListing(
                [Role.LANDLORD, Role.TENANT],
                ListingType.ENTIRE_UNIT,
            ),
            true,
        )
    })
})
