"""Deployment identity and staging boundaries, checked before DB client creation."""
import os
from urllib.parse import parse_qs, unquote, urlsplit


def environment():
    value = os.environ.get("ENVIRONMENT", "development")
    if value not in ("development", "production"):
        raise ValueError("ENVIRONMENT must be exactly development or production")
    return value


def deployment_target():
    value = os.environ.get("DEPLOYMENT_TARGET", "local")
    if value not in ("local", "staging", "production"):
        raise ValueError("DEPLOYMENT_TARGET must be local, staging or production")
    return value


def staging_database():
    # Local development can use the staging DB without being a public deployment.
    return deployment_target() == "staging" or os.environ.get("DB_NAME") == "amperaa_staging"


def publicly_hosted():
    return os.environ.get("RENDER") == "true" or os.environ.get("VERCEL") == "1" or os.environ.get("VERCEL_ENV") == "production"


def validate_database_target():
    mode, target = environment(), deployment_target()
    if publicly_hosted() or target != "local":
        if os.environ.get("ENVIRONMENT") != "production":
            raise ValueError("Public deployments require explicit ENVIRONMENT=production")
        if not os.environ.get("DEPLOYMENT_TARGET"):
            raise ValueError("Public deployments require explicit DEPLOYMENT_TARGET")
    if os.environ.get("RENDER") == "true" and target != "staging":
        raise ValueError("This Render configuration permits only DEPLOYMENT_TARGET=staging")
    if target != "staging":
        return
    if mode != "production" or os.environ.get("DB_NAME") != "amperaa_staging":
        raise ValueError("Staging requires production security and DB_NAME=amperaa_staging")
    try:
        uri = urlsplit(os.environ.get("MONGO_URL", ""))
        query = {key.lower(): value for key, value in parse_qs(uri.query).items()}
        valid = (uri.scheme in ("mongodb", "mongodb+srv") and uri.netloc
                 and uri.username and uri.password
                 and unquote(uri.path) == "/amperaa_staging"
                 and all(value in ("admin", "amperaa_staging") for value in query.get("authsource", [])))
    except ValueError:
        valid = False
    if not valid:
        # Never include the connection URL, host, username or password in errors.
        raise ValueError("Staging MONGO_URL must authenticate a staging-only user and explicitly select /amperaa_staging")


async def validate_database_access(database):
    validate_database_target()
    if deployment_target() != "staging":
        return
    if database.name != "amperaa_staging":
        raise ValueError("Staging database handle must select amperaa_staging")
    topology = await database.command("hello")
    if not topology.get("setName") and topology.get("msg") != "isdbgrid":
        raise ValueError("Staging requires a transaction-capable MongoDB replica set or Atlas cluster")
    status = await database.command("connectionStatus", showPrivileges=True)
    info = status.get("authInfo") or {}
    privileges = info.get("authenticatedUserPrivileges") or []
    if not info.get("authenticatedUsers") or not privileges:
        raise ValueError("Staging requires authenticated, database-scoped credentials")
    # Reject wildcard, cluster-wide, production and other database privileges.
    # Atlas operators must grant only readWrite on amperaa_staging.
    for privilege in privileges:
        resource = privilege.get("resource") or {}
        if resource.get("db") != "amperaa_staging" or resource.get("anyResource") or resource.get("cluster"):
            raise ValueError("Staging database credentials have privileges outside amperaa_staging")


def validate_staging_integrations():
    if not staging_database():
        return
    payment = [os.environ.get(key) for key in ("RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET")]
    if any(payment) and (not payment[0] or not payment[0].startswith("rzp_test_") or not payment[1]):
        raise ValueError("Staging accepts only a Razorpay test-mode key pair")
    if os.environ.get("RESEND_API_KEY") and not os.environ.get("STAGING_EMAIL_RECIPIENT"):
        raise ValueError("Staging email requires an explicit test STAGING_EMAIL_RECIPIENT")
    if os.environ.get("STAGING_EMAIL_RECIPIENT"):
        from email_validator import validate_email, EmailNotValidError
        try:
            validate_email(os.environ["STAGING_EMAIL_RECIPIENT"], check_deliverability=False)
        except EmailNotValidError:
            raise ValueError("STAGING_EMAIL_RECIPIENT must be one valid test email address") from None
    storage = [os.environ.get(key) for key in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL")]
    if any(storage) and (not all(storage) or os.environ.get("R2_BUCKET") != "amperaa-staging"):
        raise ValueError("Staging storage requires separate credentials and the amperaa-staging bucket")


def recovery_recipient(address):
    if staging_database():
        recipient = os.environ.get("STAGING_EMAIL_RECIPIENT")
        if not recipient:
            raise ValueError("Staging email test recipient is required")
        return recipient
    return address
