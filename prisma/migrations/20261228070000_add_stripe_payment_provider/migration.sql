-- Stripe cannot be used as a column default in this transaction.
ALTER TYPE "PaymentProvider" ADD VALUE 'STRIPE';
