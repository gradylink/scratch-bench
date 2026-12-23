// Linked into the programs sb3c compiles (src/runtimes/sb3c.ts), which have no way to print a project's list.
// After each frame it prints what the project added to the stage's "output" list, as the scratch-vm runners do.
#include "sb_internal.h"

#include <stdio.h>
#include <stdlib.h>

static const SbList *output_list(void) {
  static const SbList *found;
  static bool looked;
  if (looked) {
    return found;
  }
  looked = true;
  for (size_t t = 0; t < sb_rt.targets.len; t++) {
    const SbTarget *target = sb_rt.targets.items[t];
    if (!target->is_stage) {
      continue;
    }
    for (int32_t i = 0; i < target->sprite->list_count; i++) {
      if (sb_str_equals_ascii(target->sprite->lists[i].name, "output")) {
        found = &target->lists[i];
      }
    }
  }
  if (!found) {
    fprintf(stderr, "the project has no list named \"output\"\n");
  }
  return found;
}

void __real_sb_render_frame(void);

// The runtime calls this once a frame, after the scripts have run (--wrap=sb_render_frame).
void __wrap_sb_render_frame(void) {
  static size_t printed;
  __real_sb_render_frame();
  const SbList *list = output_list();
  if (!list || printed >= list->len) {
    return;
  }
  while (printed < list->len) {
    char *line = sb_str_to_utf8(sb_to_str(list->items[printed++]), NULL);
    printf("[PROJECT] %s\n", line);
    free(line);
  }
  fflush(stdout);
}
