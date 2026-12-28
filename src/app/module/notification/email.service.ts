import config from '../../config'

type TransactionalEmail = {
    to: string
    subject: string
    text: string
}

export const sendTransactionalEmail = async (email: TransactionalEmail) => {
    if (!config.resend_api_key || !config.resend_from_email) {
        throw new Error(
            'RESEND_API_KEY and RESEND_FROM_EMAIL are required to send email',
        )
    }

    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.resend_api_key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            from: config.resend_from_email,
            to: [email.to],
            subject: email.subject,
            text: email.text,
        }),
    })
    if (!response.ok) {
        throw new Error(
            `Resend email request failed with status ${response.status}: ${await response.text()}`,
        )
    }
}
