// Docker Compose Validator - LemonSqueezy Webhook Handler
module.exports = async (req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Signature');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const event = req.body;
    const eventName = event?.meta?.event_name;

    console.log(`Webhook received: ${eventName}`);

    // Handle order_created events
    if (eventName === 'order_created' || eventName === 'subscription_created') {
      const orderData = event.data;
      const customerEmail = orderData?.customer?.email;
      const productName = orderData?.product?.name;

      console.log(`New order: ${productName} by ${customerEmail}`);

      // Return success
      return res.status(200).json({
        success: true,
        message: 'Order processed successfully',
        order_id: orderData?.id
      });
    }

    // Handle other events
    return res.status(200).json({
      success: true,
      message: `Event ${eventName} received`
    });

  } catch (error) {
    console.error('Webhook error:', error);
    return res.status(500).json({
      success: false,
      error: 'Webhook processing failed'
    });
  }
};
