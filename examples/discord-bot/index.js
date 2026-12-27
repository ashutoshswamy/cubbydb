// A small economy bot. Run: DISCORD_TOKEN=... npm start
import { CubbyDB } from "cubbydb";
import { Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from "discord.js";

const db = new CubbyDB({ path: "./data/cubby.sqlite" });
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const commands = [
  new SlashCommandBuilder().setName("work").setDescription("Earn 10 coins"),
  new SlashCommandBuilder().setName("balance").setDescription("See your coins"),
  new SlashCommandBuilder()
    .setName("pay")
    .setDescription("Give someone coins")
    .addUserOption((option) => option.setName("to").setDescription("Who").setRequired(true))
    .addIntegerOption((option) => option.setName("amount").setDescription("How many").setMinValue(1).setRequired(true)),
];

client.once(Events.ClientReady, async () => {
  await client.application.commands.set(commands);
  console.log(`Logged in as ${client.user.tag}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const me = interaction.user.id;

  if (interaction.commandName === "work") {
    await interaction.reply(`You now have ${await db.add(`${me}.balance`, 10)} coins.`);
  } else if (interaction.commandName === "balance") {
    await interaction.reply(`You have ${(await db.get(`${me}.balance`)) ?? 0} coins.`);
  } else if (interaction.commandName === "pay") {
    const to = interaction.options.getUser("to");
    const amount = interaction.options.getInteger("amount");
    // Both balances change, or neither does.
    const paid = await db.transaction((tx) => {
      if ((tx.get(`${me}.balance`) ?? 0) < amount) return false;
      tx.add(`${me}.balance`, -amount);
      tx.add(`${to.id}.balance`, amount);
      return true;
    });
    await interaction.reply(paid ? `Paid ${to} ${amount} coins.` : { content: "You do not have enough coins.", flags: MessageFlags.Ephemeral });
  }
});

await client.login(process.env.DISCORD_TOKEN);
