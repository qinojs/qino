export const settingsSchema = {
  properties: {
    socket: {
      type: "string",
      default: "/run/qino-sites/pool.sock",
      description: "Unix socket of the process that runs the sites (Pool.listen).",
    },
  },
};
