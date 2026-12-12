# Optional V2 email sign-in

Email sign-in is optional during local building. Use **Open local studio** on the configured single-account local installation while email is not configured. Public invite-only sign-in requires a sender and a comma-separated `VIBEKIDDING_INVITED_EMAILS` list. One verified email maps to one account and shares that account's server-side projects across devices.

## Gmail or Google Workspace

The server can send sign-in codes through an existing Gmail or Workspace mailbox. This implementation uses an application password when the Google account and organization allow it. It does not implement Google OAuth mail authorization. If your account does not offer application passwords, use Resend or another authenticated TLS SMTP service instead.

Add these settings privately to the host's ignored `infra/local/stack.env`:

```dotenv
VIBEKIDDING_MAIL_PROVIDER=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-mailbox@example.com
SMTP_PASSWORD=your-google-app-password
STUDIO_MAIL_FROM=VibeKidding <your-mailbox@example.com>
VIBEKIDDING_INVITED_EMAILS=invited-parent@example.com
```

Port 587 requires STARTTLS. Port 465 is also supported with `SMTP_SECURE=true` and immediate TLS. Certificate validation stays enabled. Use a sender address the mailbox is authorized to send as. Keep the application password out of source, chat, logs and browser forms. Creating or replacing that credential is an account-owner action.

Google documents the [Gmail SMTP settings](https://developers.google.com/workspace/gmail/imap/imap-smtp) and [Workspace third-party mail setup](https://knowledge.workspace.google.com/admin/sync/set-up-gmail-with-a-third-party-email-client). Workspace policies can restrict application passwords and sending. Provider quotas and pricing still apply; successful SMTP acceptance does not prove inbox delivery.

## Resend

Existing Resend installations continue to work without selecting a provider explicitly:

```dotenv
VIBEKIDDING_MAIL_PROVIDER=resend
RESEND_API_KEY=your-server-side-resend-key
STUDIO_MAIL_FROM=VibeKidding <authorized-sender@example.com>
VIBEKIDDING_INVITED_EMAILS=invited-parent@example.com
```

Use a Resend-authorized sender. SMTP credentials are not used in Resend mode. Missing or invalid settings produce a useful configuration error before creating a sign-in challenge or sending a request.

## Apply and verify

1. Restart/redeploy the studio with its updated environment. Do not copy these settings into generated apps.
2. Open the studio, choose **Email code**, and enter an invited email address you control.
3. Confirm the email arrives, use its six-digit code within ten minutes, then sign in on a second device with a new code. Both should show the same projects.
4. Check that the first code cannot be reused. Incorrect codes are limited, and requests are limited per recipient.

The adapter makes one bounded send attempt with no automatic SMTP retry. A timeout or unusable provider result leaves the code unavailable and asks the user to request a new email later. Setup diagnostics expose provider readiness and missing variable names, never sender, recipient or secret values. No real email delivery has been verified by the adapter's injected-transport tests.

## Verify an existing password account

Open `/account-email` while signed in to the existing studio account. Request a verification code, then enter it on that page. This adds the verified email to that same account without changing its ID, username, password, sessions, projects or provider settings. Email-login codes and account-link codes are separate and cannot be substituted for each other. A verified email cannot be attached to a second account.

On a public installation, the target email must be in `VIBEKIDDING_INVITED_EMAILS` both when the verification code is requested and when it is used. Local installations can verify their owner's email without adding an invitation, but email-code login itself remains invite-only. Add the owner's verified address to the invitation list before relying on email-code login from another device.
