#!/bin/sh
# Keeps the GradeFlow containers from reaching the home LAN, Tailscale, or Cygnus itself.
# They can still reach the public internet (Google sign-in, Cloudflare tunnel).
# Runs before docker.service, so the rules exist before any container starts.
# Rebuilds into fresh chains and swaps them in, so there's no window with no rules.
set -eu
NETS="172.30.10.0/24 172.30.11.0/24 172.30.20.0/24 172.30.21.0/24"   # prod egress/internal, dev egress/internal
GFRANGE="172.30.0.0/16"
PRIVATE="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 198.18.0.0/15 224.0.0.0/4 0.0.0.0/8 127.0.0.0/8 240.0.0.0/4"
IPT=/sbin/iptables
IP6T=/sbin/ip6tables
IFS_MATCH="gf+"   # bridges are named gf-egress / gf-internal in the compose file

build4() { # $1 = suffix
  F=GRADEFLOW-FWD$1; I=GRADEFLOW-IN$1
  $IPT -N $F 2>/dev/null || $IPT -F $F
  $IPT -N $I 2>/dev/null || $IPT -F $I
  # replies to connections started from outside (the Tailscale-only dev port). --ctdir REPLY means
  # a connection a container started itself never matches, even one opened before the rules loaded
  $IPT -A $F -m conntrack --ctstate ESTABLISHED,RELATED --ctdir REPLY -j RETURN
  # containers on the same GradeFlow network can talk to each other, nothing else private
  for n in $NETS; do $IPT -A $F -s $n -d $n -j RETURN; done
  for p in $PRIVATE; do $IPT -A $F -s $GFRANGE -d $p -j DROP; done
  for p in $PRIVATE; do $IPT -A $F -i $IFS_MATCH -d $p -j DROP; done
  # nothing from GradeFlow containers to Cygnus itself, not even replies to old connections
  $IPT -A $I -s $GFRANGE -j DROP
  $IPT -A $I -i $IFS_MATCH -j DROP
}
swap4() { # point DOCKER-USER/INPUT at the new chains, then drop the old ones
  $IPT -N DOCKER-USER 2>/dev/null || true   # docker keeps an existing DOCKER-USER chain
  $IPT -I DOCKER-USER 1 -j GRADEFLOW-FWD-NEW
  $IPT -I INPUT 1 -j GRADEFLOW-IN-NEW
  while $IPT -D DOCKER-USER -j GRADEFLOW-FWD 2>/dev/null; do :; done
  while $IPT -D INPUT -j GRADEFLOW-IN 2>/dev/null; do :; done
  for c in GRADEFLOW-FWD GRADEFLOW-IN; do $IPT -F $c 2>/dev/null && $IPT -X $c; done
  $IPT -E GRADEFLOW-FWD-NEW GRADEFLOW-FWD; $IPT -E GRADEFLOW-IN-NEW GRADEFLOW-IN
}
build4 -NEW; swap4

# IPv6: GradeFlow networks have IPv6 off; drop anything v6 from their bridges anyway.
# In DOCKER-USER (docker runs it before its own v6 accepts) and at the top of FORWARD/INPUT.
$IP6T -N DOCKER-USER 2>/dev/null || true
for c in "DOCKER-USER" "FORWARD" "INPUT"; do
  while $IP6T -D $c -i $IFS_MATCH -j DROP 2>/dev/null; do :; done
  $IP6T -I $c 1 -i $IFS_MATCH -j DROP
done

# self-check
$IPT -C DOCKER-USER -j GRADEFLOW-FWD && $IPT -C INPUT -j GRADEFLOW-IN
