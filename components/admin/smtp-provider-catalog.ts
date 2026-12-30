export type ProviderGroup = "Transactional" | "Mailbox" | "Generic";

export type SmtpProvider = {
  id: string;
  name: string;
  group: ProviderGroup;
  logo?: string;
  documentation: string;
  setup: string;
  secretLabel?: string;
};

export const smtpProviderCatalog: readonly SmtpProvider[] = [
  { id:"resend", name:"Resend", group:"Transactional", logo:"resend.png", documentation:"https://resend.com/features/email-api", setup:"Verify your sending domain, then create a restricted sending key.", secretLabel:"Resend sending key" },
  { id:"sendgrid", name:"Twilio SendGrid", group:"Transactional", documentation:"https://www.twilio.com/docs/sendgrid/for-developers/sending-email/getting-started-smtp", setup:"Authenticate your sender and create a restricted Mail Send key. SendGrid’s SMTP username is apikey.", secretLabel:"SendGrid Mail Send key" },
  { id:"amazon-ses", name:"Amazon SES", group:"Transactional", documentation:"https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html", setup:"Verify your sender and create SMTP credentials in the chosen AWS region. SES SMTP credentials are not your AWS access keys. Sandbox requests are restricted to verified recipients." },
  { id:"gmail", name:"Gmail / Google", group:"Mailbox", documentation:"https://developers.google.com/workspace/gmail/api/guides/sending", setup:"Requires authorized Gmail send-only access to the mailbox and an approved From address. Do not enter your Google password." },
  { id:"outlook", name:"Microsoft 365 / Outlook", group:"Mailbox", documentation:"https://learn.microsoft.com/en-us/graph/api/user-sendmail", setup:"Requires Microsoft Graph Mail.Send authorization, tenant consent where required, and a permitted mailbox. Do not enter your Microsoft password." },
  { id:"zoho-mail", name:"Zoho Mail", group:"Mailbox", logo:"zoho-mail.svg", documentation:"https://www.zoho.com/mail/help/zoho-smtp.html", setup:"Select your Zoho Mail datacenter and account type. Use your mailbox address and an SMTP-authorized app password if required." },
  { id:"other", name:"Other", group:"Generic", documentation:"https://nodemailer.com/smtp/", setup:"Enter a public SMTP hostname and use the secure port and credentials issued by your relay. Use an approved From address." },
];

export const smtpProviderGroups: ProviderGroup[] = ["Transactional", "Mailbox", "Generic"];
