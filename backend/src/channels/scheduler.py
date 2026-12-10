import logging
from apscheduler.schedulers.background import BackgroundScheduler
from src.database import SessionLocal
from . import telegram, providers, health
from .inbox import sync_mail

scheduler = BackgroundScheduler(timezone="Asia/Ho_Chi_Minh")


def run_job(function, *args):
    db = SessionLocal()
    try:
        function(db, *args)
    except Exception as exc:
        db.rollback()
        if function is sync_mail:
            provider = args[0]
            health.record(db, provider, providers.account(provider), "sync", health.error_status(exc))
            db.commit()
        # HTTP exceptions may contain credentials in their URL.
        logging.getLogger(__name__).warning(
            "CRM channel job %s failed (%s)", function.__name__, type(exc).__name__
        )
    finally:
        db.close()


def start():
    if scheduler.running:
        return
    if telegram.enabled():
        scheduler.add_job(
            run_job,
            "interval",
            seconds=45,
            args=[telegram.tick],
            id="telegram",
            replace_existing=True,
        )
    for provider in ("gmail", "outlook"):
        if providers.configured(provider):
            scheduler.add_job(
                run_job,
                "interval",
                minutes=2,
                args=[sync_mail, provider],
                id=provider,
                replace_existing=True,
            )
    if scheduler.get_jobs():
        scheduler.start()
