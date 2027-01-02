/* Linux-only fixed render entry point. No user-authored code or arguments.
 * Build as a normal unprivileged executable with the host's Linux headers.
 * The parent controls the runtime, script path and one private work directory.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#if defined(__x86_64__)
#define HOST_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define HOST_ARCH AUDIT_ARCH_AARCH64
#else
#error Unsupported Linux architecture
#endif
#define DENY_CALL(name) \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_##name, 0, 1), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)

static void fail(const char *reason) {
  fprintf(stderr, "director-isolate: %s\n", reason);
  exit(125);
}

static void no_network(void) {
  struct sock_filter code[] = {
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, HOST_ARCH, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#ifdef __x86_64__
    BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 0x40000000U, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
#endif
    /* Anonymous local socketpair IPC is needed for Node's child stdio. */
    DENY_CALL(socket), DENY_CALL(connect), DENY_CALL(bind), DENY_CALL(listen),
    DENY_CALL(accept), DENY_CALL(accept4), DENY_CALL(sendto),
    DENY_CALL(sendmmsg), DENY_CALL(sendmsg), DENY_CALL(io_uring_setup),
    DENY_CALL(ptrace), DENY_CALL(process_vm_readv), DENY_CALL(process_vm_writev),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog policy = {sizeof(code) / sizeof(code[0]), code};
  if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &policy) != 0)
    fail("kernel network isolation unavailable");
}

static void limit(int resource, rlim_t maximum) {
  struct rlimit r;
  if (getrlimit(resource, &r) != 0) fail("getrlimit");
  if (r.rlim_cur > maximum) r.rlim_cur = maximum;
  r.rlim_max = r.rlim_cur;
  if (setrlimit(resource, &r) != 0) fail("setrlimit");
}

#define READ_FS (LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR)
#define EXEC_FS (LANDLOCK_ACCESS_FS_EXECUTE | READ_FS)
static void allow_fs(int rules, const char *path, uint64_t rights, int optional) {
  int fd = open(path, O_PATH | O_CLOEXEC);
  if (fd < 0 && optional && errno == ENOENT) return;
  struct stat s;
  if (fd < 0 || fstat(fd, &s) != 0) fail("required path unavailable");
  if (!S_ISDIR(s.st_mode)) rights &= ~LANDLOCK_ACCESS_FS_READ_DIR;
  struct landlock_path_beneath_attr rule = { .parent_fd=fd, .allowed_access=rights };
  if (syscall(__NR_landlock_add_rule, rules, LANDLOCK_RULE_PATH_BENEATH, &rule, 0))
    fail("landlock rule rejected");
  close(fd);
}

/* Some container runtimes disable Landlock. Node file permissions, cleared
 * environment, seccomp and process limits are mandatory independently. */
static void filesystem(const char *node, char **paths) {
  int abi = syscall(__NR_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
  if (abi < 0 && (errno == ENOSYS || errno == EOPNOTSUPP)) return;
  if (abi < 1) fail("landlock probe failed");
  uint64_t scratch = READ_FS | LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_REMOVE_FILE |
    LANDLOCK_ACCESS_FS_REMOVE_DIR | LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_MAKE_DIR;
  if (abi >= 3) scratch |= LANDLOCK_ACCESS_FS_TRUNCATE;
  uint64_t handled = scratch | LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_MAKE_SYM |
    LANDLOCK_ACCESS_FS_MAKE_FIFO | LANDLOCK_ACCESS_FS_MAKE_SOCK |
    LANDLOCK_ACCESS_FS_MAKE_CHAR | LANDLOCK_ACCESS_FS_MAKE_BLOCK;
  if (abi >= 2) handled |= LANDLOCK_ACCESS_FS_REFER;
  struct landlock_ruleset_attr attr = { .handled_access_fs=handled };
  int rules = syscall(__NR_landlock_create_ruleset, &attr, sizeof(attr), 0);
  if (rules < 0) fail("landlock creation failed");
  allow_fs(rules, ".", scratch, 0);
  allow_fs(rules, node, EXEC_FS, 0);
  /* Linux checks EXECUTE on the ELF interpreter too. Only the specific
   * Debian loader gets execute permission, never its enclosing directory. */
#if defined(__x86_64__)
  allow_fs(rules, "/lib64/ld-linux-x86-64.so.2", EXEC_FS, 1);
#elif defined(__aarch64__)
  allow_fs(rules, "/lib/ld-linux-aarch64.so.1", EXEC_FS, 1);
#endif
  for (int i=0;paths[i];i++) allow_fs(rules, paths[i], i==0 ? EXEC_FS : READ_FS, 0);
  const char *const libs[]={"/lib", "/lib64", "/usr/lib", "/usr/share", "/etc/ld.so.cache",
    "/etc/fonts", "/var/cache/fontconfig", "/etc/localtime", "/dev/urandom",
    "/dev/random", "/proc/self/stat", "/proc/self/status", "/proc/cpuinfo", "/proc/meminfo",
    "/sys/devices/system/cpu", "/sys/fs/cgroup", NULL};
  for (int i=0;libs[i];i++) allow_fs(rules,libs[i],READ_FS,1);
  /* Node initializes OpenSSL before the script starts. Debian's default
   * config must be readable, without exposing the SSL directory or keys. */
  allow_fs(rules,"/etc/ssl/openssl.cnf",LANDLOCK_ACCESS_FS_READ_FILE,1);
  allow_fs(rules,"/usr/bin/ffmpeg",EXEC_FS,1);
  allow_fs(rules,"/dev/null",LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_WRITE_FILE,0);
  if (syscall(__NR_landlock_restrict_self,rules,0)) fail("landlock activation failed");
  close(rules);
}

int main(int argc, char **argv) {
  const char suffix[]="/scripts/director-render.mjs";
  struct stat st;
  if (argc != 3 || argv[1][0]!='/' || argv[2][0]!='/' ||
      stat(".",&st) || st.st_uid!=geteuid() || (st.st_mode & 077))
    fail("expected a private directory and two absolute paths");
  char *node=realpath(argv[1],NULL), *entry=realpath(argv[2],NULL), *work=getcwd(NULL,0);
  if (!node || !entry || !work || !strcmp(work,"/") || strlen(entry) <= strlen(suffix))
    fail("required paths missing");
  size_t n=strlen(entry)-strlen(suffix);
  if (strcmp(entry+n,suffix)) fail("unexpected script");
  char *dirs[]={"node_modules","src/lib","scripts","assets","package.json",NULL};
  char *paths[7]={0};
  char *args[24]={node,"--experimental-strip-types","--max-old-space-size=768",
    "--permission","--allow-child-process","--allow-addons"};
  int k=6;
  for(int i=0;dirs[i];i++){
    if (asprintf(&paths[i],"%.*s/%s",(int)n,entry,dirs[i])<0 ||
        asprintf(&args[k++],"--allow-fs-read=%s",paths[i])<0) fail("memory");
  }
  /* Some local Node runtimes supply shared packages next to bin/node. */
  char *runtime=strdup(node), *shared=NULL;
  if (!runtime) fail("memory");
  *strrchr(runtime,'/')=0;
  if (asprintf(&shared,"%s/../node_modules",runtime)<0) fail("memory");
  paths[5]=realpath(shared,NULL);
  if (paths[5] && asprintf(&args[k++],"--allow-fs-read=%s",paths[5])<0)
    fail("memory");
  if (asprintf(&args[k++],"--allow-fs-read=%s",work)<0 ||
      asprintf(&args[k++],"--allow-fs-write=%s",work)<0) fail("memory");
  args[k++]="--allow-fs-read=/etc/fonts";
  args[k++]=entry;
  if (clearenv() || setenv("PATH","/usr/bin:/bin",1) || setenv("HOME",work,1) ||
      setenv("TMPDIR",work,1) || setenv("NODE_NO_WARNINGS","1",1) ||
      setenv("VIPS_CONCURRENCY","2",1) || setenv("FONTCONFIG_PATH","/etc/fonts",1))
    fail("environment");
  umask(077);
  if (close_range(3,~0U,0) != 0) fail("could not close inherited descriptors");
  limit(RLIMIT_CORE,0);
  limit(RLIMIT_CPU,240);
  limit(RLIMIT_NOFILE,256);
  limit(RLIMIT_FSIZE,2147483648ULL); /* includes full HD 240-frame raw take */
  alarm(240);
  if (prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)) fail("no-new-privileges");
  filesystem(node,paths);
  no_network();
  execv(node,args);
  if (errno == EACCES) fail("node execution denied");
  fail("renderer launch failed");
}
