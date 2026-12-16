# Spanish invitation links

The English link format stays unchanged. For eligible Spanish-language recipients, run the existing issuer with `MC_PERMISSION_LANG=es` to create the Spanish notice and two Spanish links. These carry a different invitation digest namespace so rewriting the URL or changing the requested language cannot save against the other language's notice. Do not edit the language or token in the URL after issuance.

Deploy the updated `mc-email-offer-choice` Edge Function before rolling out the Vercel page. It supports both formats. No schema migration is required. Verify English Yes/No, Spanish Yes/No, and both rejection cases when the language is changed, using synthetic invitations. Also verify opening a link alone does not save an answer. Ship no customer messages until each recipient's eligibility is documented. Avoid any URL rewriting or link tracking for these invitation links.
