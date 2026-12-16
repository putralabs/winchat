use std::sync::Arc;

use lettre::{
    message::{header::ContentType, Mailbox, MultiPart, SinglePart},
    transport::smtp::AsyncSmtpTransport,
    AsyncTransport, Message, Tokio1Executor,
};

use crate::{
    config::Config,
    error::{AppError, AppResult},
};

#[derive(Clone)]
pub struct Mailer {
    transport: Option<Arc<AsyncSmtpTransport<Tokio1Executor>>>,
    from: Mailbox,
    app_url: String,
}

impl Mailer {
    pub fn from_config(config: &Config) -> AppResult<Self> {
        let from = config.mail_from.parse::<Mailbox>().map_err(|error| {
            tracing::error!(error = %error, "invalid MAIL_FROM address");
            AppError::Internal("Email is misconfigured".to_string())
        })?;

        let transport = match config.smtp_url.as_deref() {
            Some(url) => {
                let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(url)
                    .map_err(|error| {
                        tracing::error!(error = %error, "invalid SMTP_URL");
                        AppError::Internal("Email is misconfigured".to_string())
                    })?
                    .build();
                tracing::info!("SMTP email delivery enabled");
                Some(Arc::new(transport))
            }
            None => {
                tracing::info!("SMTP_URL is not set, email links will only be logged");
                None
            }
        };

        Ok(Self {
            transport,
            from,
            app_url: config.app_url.trim_end_matches('/').to_string(),
        })
    }

    pub async fn send_verification(
        &self,
        to: &str,
        display_name: &str,
        token: &str,
    ) -> AppResult<bool> {
        let link = format!("{}/verify-email?token={token}", self.app_url);
        let subject = "Verify your WinChat email";
        let text = format!(
            "Hi {display_name},\n\nConfirm your email address to finish setting up WinChat.\n\n{link}\n\nIf you did not create this account, you can ignore this email."
        );
        let html = format!(
            r#"<div style="background:#f2eee5;padding:32px;font-family:system-ui,sans-serif;color:#1a1713">
  <div style="max-width:520px;margin:0 auto;background:#fbf8f1;border:1px solid #d8d1c3;border-radius:16px;padding:32px">
    <div style="font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#b82e18">WinChat</div>
    <h1 style="margin:16px 0 12px;font-size:28px;line-height:1.2">Confirm your email</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Hi {name}, confirm your email address to finish setting up your account.</p>
    <p style="margin:24px 0"><a href="{link}" style="display:inline-block;background:#d93a22;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Verify email</a></p>
    <p style="margin:0;font-size:13px;line-height:1.6;color:#6f6558">If the button does not work, paste this link into your browser:<br><a href="{link}" style="color:#b82e18;word-break:break-all">{link}</a></p>
    <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#6f6558">If you did not create this account, you can ignore this email.</p>
  </div>
</div>"#,
            name = escape_html(display_name),
            link = escape_html(&link),
        );
        self.send(to, subject, text, html).await
    }

    pub async fn send_password_reset(
        &self,
        to: &str,
        display_name: &str,
        token: &str,
    ) -> AppResult<bool> {
        let link = format!("{}/reset-password?token={token}", self.app_url);
        let subject = "Reset your WinChat password";
        let text = format!(
            "Hi {display_name},\n\nUse this link to choose a new password. It expires in 30 minutes.\n\n{link}\n\nIf you did not ask for this, you can ignore this email."
        );
        let html = format!(
            r#"<div style="background:#f2eee5;padding:32px;font-family:system-ui,sans-serif;color:#1a1713">
  <div style="max-width:520px;margin:0 auto;background:#fbf8f1;border:1px solid #d8d1c3;border-radius:16px;padding:32px">
    <div style="font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#b82e18">WinChat</div>
    <h1 style="margin:16px 0 12px;font-size:28px;line-height:1.2">Reset your password</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Hi {name}, use the button below to choose a new password. This link expires in 30 minutes.</p>
    <p style="margin:24px 0"><a href="{link}" style="display:inline-block;background:#d93a22;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Choose a new password</a></p>
    <p style="margin:0;font-size:13px;line-height:1.6;color:#6f6558">If the button does not work, paste this link into your browser:<br><a href="{link}" style="color:#b82e18;word-break:break-all">{link}</a></p>
    <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#6f6558">If you did not ask for this, you can ignore this email.</p>
  </div>
</div>"#,
            name = escape_html(display_name),
            link = escape_html(&link),
        );
        self.send(to, subject, text, html).await
    }

    async fn send(&self, to: &str, subject: &str, text: String, html: String) -> AppResult<bool> {
        let Some(transport) = self.transport.as_ref() else {
            return Ok(false);
        };
        let to = to.parse::<Mailbox>().map_err(|error| {
            tracing::error!(error = %error, "invalid recipient email");
            AppError::Internal("Email is misconfigured".to_string())
        })?;
        let message = Message::builder()
            .from(self.from.clone())
            .to(to)
            .subject(subject)
            .multipart(
                MultiPart::alternative()
                    .singlepart(
                        SinglePart::builder()
                            .header(ContentType::TEXT_PLAIN)
                            .body(text),
                    )
                    .singlepart(
                        SinglePart::builder()
                            .header(ContentType::TEXT_HTML)
                            .body(html),
                    ),
            )
            .map_err(|error| {
                tracing::error!(error = %error, "could not build email");
                AppError::Internal("Email could not be prepared".to_string())
            })?;

        match transport.send(message).await {
            Ok(_) => Ok(true),
            Err(error) => {
                tracing::error!(error = %error, "could not send email");
                Ok(false)
            }
        }
    }
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
