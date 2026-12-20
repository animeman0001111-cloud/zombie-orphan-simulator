# Zombie & Orphan Process Simulator
Shows real zombie and orphan processes on Ubuntu using C (fork, waitid, waitpid), Node.js/Express, SSE and vanilla JS.

## Install and run (Ubuntu)
    sudo apt update
    sudo apt install -y build-essential nodejs npm
    cd zombie-orphan-simulator
    npm install
    npm start
Open http://localhost:3000. Requires Node.js 18 or newer (`node -v`).

## How it works
The server compiles the C programs, runs them in their own process groups and reads their JSON events. States come from /proc/PID/stat.

- Zombie: the child exits; the parent confirms with WNOWAIT without reaping. "Call wait()" runs waitpid().
- Orphan: the parent exits; the child reports its new getppid().

## Check it
While a zombie exists: `ps -o pid,ppid,stat,cmd -C zombie` shows state Z.

## Safety
Only fixed actions are accepted. Reset, Ctrl+C or closing all tabs (10 s) kills the simulation's process groups.
