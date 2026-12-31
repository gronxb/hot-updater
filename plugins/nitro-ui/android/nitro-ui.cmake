if(DEFINED HOT_UPDATER_CORE_DIR)
  add_subdirectory("${HOT_UPDATER_CORE_DIR}/src/main/cpp" "${CMAKE_CURRENT_BINARY_DIR}/hot-updater-core-build")
  target_link_libraries(NitroUIRuntime PRIVATE hotupdater_runtime_recovery)
endif()
