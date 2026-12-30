// The one program the mod runs: a shell script for macOS and Linux that prints this computer's counters, a word and its values on
// each line. It reads only what is asked for, needs no rights and writes nothing.

const MAC = {
  // The share of the last second the processors worked. macOS keeps no counter that a shell can read, so iostat waits a second.
  cpu: `iostat -n 0 -c 2 -w 1 | awk 'END{print "cpu", $1, $2, $3}'
sysctl -n vm.loadavg hw.logicalcpu | awk 'NR==1{print "load", $2} NR==2{print "cores", $1}'`,
  // Memory as Activity Monitor counts it (apps, wired, compressed), with macOS's own pressure level.
  memory: `{ sysctl -n kern.memorystatus_vm_pressure_level hw.memsize vm.swapusage; vm_stat; } | awk '
    NR==1{p=$1} NR==2{t=$1} NR==3{u=$6; m=index("KMG",substr(u,length(u))); printf "swap %.0f\\n",u*1024^m}
    /page size of/{s=$8} /^Anonymous pages/{a=$3} /^Pages purgeable/{g=$3} /^Pages wired/{w=$4} /occupied by compressor/{c=$5}
    END{printf "memory %.0f %.0f %s\\n",(a-g+w+c)*s,t,p}'`,
  storage: `df -k /System/Volumes/Data 2>/dev/null | awk 'NR==2{printf "storage %.0f %.0f\\n",$4*1024,$2*1024}'`,
  // Wired and Wi-Fi interfaces only: a VPN's traffic passes through these too and would count twice.
  network: `netstat -ibn | awk '/<Link#/ && $1 ~ /^en[0-9]+$/ {print "net", $1, $(NF-4), $(NF-1)}'`,
  // The counters of each real disk. A disk image's reads are its file's reads over again, so it is left out.
  disk: `ioreg -r -l -c IOBlockStorageDevice -d 3 -w0 | awk '
    /^\\+-o /{virtual=0; dev=$0; sub(/.*id /,"",dev); sub(/,.*/,"",dev)}
    /Virtual Interface/{virtual=1}
    /"Statistics" = / && !virtual {r=w=ro=wo=""; n=split($0,f,/[{},]/); for(i=1;i<=n;i++){split(f[i],kv,"=");
      if(kv[1]=="\\"Bytes (Read)\\"")r=kv[2]; else if(kv[1]=="\\"Bytes (Write)\\"")w=kv[2];
      else if(kv[1]=="\\"Operations (Read)\\"")ro=kv[2]; else if(kv[1]=="\\"Operations (Write)\\"")wo=kv[2]}
      if(r!="")print "io", dev, r, w, ro, wo}'`,
  processes: `ps -Aceo pcpu=,rss=,comm= | sed 's/^/proc /'`,
};

const LINUX = {
  cpu: `awk '/^cpu /{printf "ticks %.0f %.0f %.0f %.0f\\n",$2+$3,$4+$7+$8,$5+$6,$2+$3+$4+$5+$6+$7+$8+$9}' /proc/stat
awk '{print "load", $1}' /proc/loadavg; echo "cores $(nproc)"`,
  memory: `awk '/^MemTotal/{t=$2} /^MemAvailable/{a=$2} /^SwapTotal/{st=$2} /^SwapFree/{sf=$2}
  END{f=a/t; printf "memory %.0f %.0f %d\\nswap %.0f\\n",(t-a)*1024,t*1024,(f<0.05?4:f<0.1?2:1),(st-sf)*1024}' /proc/meminfo`,
  // In WSL, Ubuntu's own disk is only an upper limit inside a file on C:, so the smaller of the two is what is really free.
  storage: `w=; grep -qi microsoft /proc/version && w=/mnt/c
df -Pk "$HOME" $w 2>/dev/null | awk 'NR>1 && $4~/^[0-9]+$/ && (NR==2 || $4<f){f=$4; s=$2} END{if(s)printf "storage %.0f %.0f\\n",f*1024,s*1024}'`,
  // Interfaces with hardware behind them; in a container there may be none, so then all but the loopback.
  network: `hw=; for i in /sys/class/net/*; do [ -e "$i/device" ] && hw="$hw \${i##*/}"; done
awk -v hw="$hw" 'BEGIN{split(hw,a," "); for(k in a)want[a[k]]=1} NR>2{sub(/:/," "); if(hw==""?$1!="lo":($1 in want))print "net",$1,$2,$10}' /proc/net/dev`,
  disk: `for d in /sys/block/*; do [ -e "$d/device" ] && awk -v d="\${d##*/}" '$3==d{printf "io %s %.0f %.0f %s %s\\n",d,$6*512,$10*512,$4,$8}' /proc/diskstats; done`,
  processes: `ps -eo pcpu=,rss=,comm= | sed 's/^/proc /'`,
};

export const PARTS = Object.keys(MAC);

// The CPU reading waits a second, so it goes first and the counters are read just before the answer comes.
export function script(want) {
  const of = (os) => PARTS.filter((p) => want.includes(p)).map((p) => os[p]).join("\n") || ":";
  return `export LC_ALL=C
case "$(uname)" in
Darwin) echo os mac
${of(MAC)}
;;
Linux) echo os linux
${of(LINUX)}
;;
*) echo os other;;
esac
:`;
}
