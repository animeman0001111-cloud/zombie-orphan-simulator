#define _GNU_SOURCE
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>

static void child_exit(int sig) { (void)sig; _exit(7); }

int main(void) {
    char cmd[32];
    pid_t child = -1;
    int dead = 0;
    setvbuf(stdout, NULL, _IOLBF, 0);
    alarm(300); /* safety timeout */
    printf("{\"event\":\"parent\",\"pid\":%d,\"ppid\":%d}\n", getpid(), getppid());
    while (fgets(cmd, sizeof cmd, stdin)) {
        if (!strcmp(cmd, "create-child\n") && child < 0) {
            signal(SIGTERM, child_exit);
            child = fork();
            if (child == 0) {
                prctl(PR_SET_PDEATHSIG, SIGKILL);
                for (;;) pause();
            }
            signal(SIGTERM, SIG_DFL);
            if (child < 0) printf("{\"event\":\"error\",\"message\":\"fork() failed\"}\n");
            else printf("{\"event\":\"child\",\"pid\":%d,\"ppid\":%d}\n", child, getpid());
        } else if (!strcmp(cmd, "terminate-child\n") && child > 0 && !dead) {
            siginfo_t info;
            kill(child, SIGTERM);
            /* WNOWAIT: confirm the exit but leave the zombie in the table */
            if (waitid(P_PID, child, &info, WEXITED | WNOWAIT) == 0) {
                dead = 1;
                printf("{\"event\":\"zombie\",\"pid\":%d}\n", child);
            } else printf("{\"event\":\"error\",\"message\":\"waitid() failed\"}\n");
        } else if (!strcmp(cmd, "reap\n") && dead) {
            int status;
            if (waitpid(child, &status, 0) == child) {
                printf("{\"event\":\"reaped\",\"pid\":%d,\"code\":%d}\n", child, WEXITSTATUS(status));
                dead = 0;
                child = 0; /* one child per run */
            } else printf("{\"event\":\"error\",\"message\":\"waitpid() failed\"}\n");
        }
    }
    if (child > 0) { kill(child, SIGKILL); waitpid(child, NULL, 0); }
    return 0;
}
