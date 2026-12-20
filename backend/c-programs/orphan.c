#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static volatile sig_atomic_t stop;
static void on_term(int sig) { (void)sig; stop = 1; }

int main(void) {
    char cmd[32];
    pid_t child = -1;
    setvbuf(stdout, NULL, _IOLBF, 0);
    signal(SIGCHLD, SIG_IGN); /* this demo never leaves a zombie */
    alarm(300);
    printf("{\"event\":\"parent\",\"pid\":%d,\"ppid\":%d}\n", getpid(), getppid());
    while (fgets(cmd, sizeof cmd, stdin)) {
        if (!strcmp(cmd, "create-child\n") && child < 0) {
            pid_t parent = getpid();
            child = fork();
            if (child == 0) {
                int moved = 0;
                signal(SIGTERM, on_term);
                for (int i = 0; i < 1200 && !stop; i++) { /* lives at most 120 s */
                    if (!moved && getppid() != parent) {
                        moved = 1;
                        printf("{\"event\":\"reparented\",\"pid\":%d,\"oldPpid\":%d,\"ppid\":%d}\n", getpid(), parent, getppid());
                    }
                    usleep(100000);
                }
                printf("{\"event\":\"child_exit\",\"pid\":%d}\n", getpid());
                _exit(0);
            }
            if (child < 0) printf("{\"event\":\"error\",\"message\":\"fork() failed\"}\n");
            else printf("{\"event\":\"child\",\"pid\":%d,\"ppid\":%d}\n", child, parent);
        } else if (!strcmp(cmd, "terminate-parent\n") && child > 0) {
            printf("{\"event\":\"parent_exit\",\"pid\":%d}\n", getpid());
            _exit(0);
        }
    }
    if (child > 0) kill(child, SIGKILL);
    return 0;
}
