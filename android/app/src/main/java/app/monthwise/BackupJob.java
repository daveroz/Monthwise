package app.monthwise;

import android.app.job.JobParameters;
import android.app.job.JobService;

/**
 * The scheduled backup to Google Drive (DriveBackup.schedule): runs on its own, app open or not, once a day, a week or
 * a month, on Wi-Fi only if asked. A failure that may pass (no connection, Drive busy) is tried again later.
 */
public class BackupJob extends JobService {
    private volatile Thread worker;

    @Override
    public boolean onStartJob(JobParameters params) {
        worker = new Thread(() -> {
            int result = DriveBackup.run(getApplicationContext(), false);
            jobFinished(params, result == DriveBackup.RETRY);
        }, "drive-backup");
        worker.start();
        return true; // still working, on the thread
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        Thread t = worker;
        if (t != null) t.interrupt();
        return true; // the conditions went away mid-backup: try again when they're back
    }
}
